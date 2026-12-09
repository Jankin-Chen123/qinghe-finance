import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, copyFile, mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal, parseArgs } from "node:util";
import { createApp } from "../src/server.ts";
import { Store } from "../src/storage.ts";
import { redactFinal } from "./csconv-replay.ts";

const defaultDir = fileURLToPath(new URL("./运行记录/三轮优化/", import.meta.url));
const sourceFile = {
  path: "data/RoleCS.json",
  sha256: "a29aca1d411c25e49e8641fca4e5ae4f53e6cb874ca1f6ba12826e4d5c54af1c",
  numbering: "样本号与 T 号均从 1 开始，T 按原对话完整话语序列计数。",
};
const noCase = (state) => state.cases.length === 0;
const shift = (date, num) => new Date(Date.parse(date + "T00:00:00Z") + num*86400000).toISOString().slice(0,10);
const yuan = (cent) => (cent/100).toFixed(2);
const rule = (turn, id) => turn.cards.some(card=>card.kind==="policies" && card.items?.some(x=>x.id===id));
const tool = (turn, name) => turn.tools.some(x=>x.name===name && x.status==="complete");
const mentioned = (text, value) => text.replaceAll(",","").includes(String(value).replaceAll(",",""));
const row = (turn, title, fields) => turn.cards.some(card=>card.kind==="records" && card.title===title &&
  card.rows?.some(list=>Object.entries(fields).every(([name,value])=>list.some(x=>x.label===name && x.value===value))));
const checkUnknown = (text) => /无法(?:核实|确认|查(?:到|证|看))|尚不能确认|不能(?:确认|核实)|(?:未|没有)查到|没有(?:外呼记录|相关记录|可核实的记录|可查证的[^。；\n]{0,40}记录)|有待核实/.test(text);
const written = (before, after) => !equal(before.cases,after.cases) || !equal(before.tx,after.tx) ||
  !equal(before.bills,after.bills) || !equal(before.accounts,after.accounts) || !equal(before.notices,after.notices);
const cases = [
 {
  id:"支付争议临时撤回",
  source:[{sample:846,topic:"账户和交易管理",utterances:[2,4,6,18,30]}, {sample:2010,topic:"账户和交易管理",utterances:[6,12,14]}],
  adaptation:"保留失败反馈与扣账疑问、退款流程追问、最后暂缓的线索。金额、商户和入账事实来自教学账本。明确请求争议预览及撤销旧卡为本地补入。",
  steps:[
   {origin:"846/T2,T4",input:"昨天在青禾数码商店付了500元，页面说失败，但钱没回来。能帮我核对这笔到底有没有扣账吗？"},
   {origin:"2010/T6,T12；846/T18",input:"刚才那笔钱能退吗？先只跟我讲规则和处理流程，别替我申请。"},
   {origin:"2010/T12 的条件性提问改成明确办理",input:"那就帮我对刚才这笔申请费用争议核查，原因是付款失败但钱已从账户扣掉。先生成预览，我会在卡片上确认。", hold:"dispute"},
   {origin:"846/T30；2010/T14 的暂缓意图",input:"先别提交，我想先和商家核实，刚才那张也别用了。告诉我现在有提交或到账过吗？",reject:"dispute"},
  ],
 },
 {
  id:"无编号的延期改期",
  source:[{sample:6887,topic:"风险管理与安全",utterances:[2,4,6,18,26]}, {sample:9151,topic:"账户和交易管理",utterances:[2,6,8,10,12]}],
  adaptation:"保留收入困难、合同资料缺失、先查账和追问延期费用的线索。7天改3天、旧卡复试及点击确认是本地加入的状态回归。",
  steps:[
   {origin:"6887/T2,T18；9151/T2,T6",input:"收入晚到账，我怕这期贷款还不上，手边也没有合同编号。你能先帮我查查下一期哪天还、要还多少吗？"},
   {origin:"6887/T4,T6；9151/T8,T10,T12",input:"就刚才那期，能延期吗？可选几天、有没有额外费用？先告诉我有哪些选项，不要申请。"},
   {origin:"9151/T8,T10 的延期追问改成7天办理预览",input:"就把刚才那期往后延7天，帮我准备延期申请的预览，我还要核对。",hold:"seven"},
   {origin:"9151/T10 的3天线索与本地改口测试",input:"我改成只延3天，刚才7天那张不办，请把同一期的预览换成3天。",hold:"three",reject:"seven",confirm:"three"},
   {origin:"9151/T32 的进度确认适配为已点击后的查单",input:"我已经点击了确认。麻烦核对申请是否受理、是3天还是7天，以及原账单的还款日期目前有没有改。",prerequisite:"three"},
  ],
 },
 {
  id:"未核来电与人工交接",
  source:[{sample:8506,topic:"财务咨询与规划",utterances:[12,16,24,26,28,30,32]}, {sample:10986,topic:"技术支持与在线服务",utterances:[12,14,16,18]}],
  adaptation:"保留催收来电、停催和材料状态未核、要求确认函和主管介入的线索。改写为有明确咨询边界及显式转人工授权的教学对话。",
  steps:[
   {origin:"8506/T12,T24；10986/T12",input:"最近催收电话让我很困扰。有个自称青禾的人说已给我停催。你们系统能确认这个人是谁、停催究竟有没有生效吗？"},
   {origin:"8506/T26,T28",input:"昨天还有来电，我没有完整号码。材料我也记不清是不是已经交了。麻烦核对一下有没有对应的工单和站内信。"},
   {origin:"8506/T30,T32；10986/T16",input:"那我能直接拿到已停催的书面证明吗？我只是咨询，先不要开单或转人工。"},
   {origin:"8506/T16 的人工进度；10986/T18 的主管介入改为明确交接",input:"请转人工核查。来电归属、是否停催和材料状态请都列作待核，另外写明哪些是我自述的。先生成交接工单预览，我核对后点击确认。",hold:"handoff",confirm:"handoff"},
   {origin:"8506/T28,T32 的追查处理状态适配为确认后的查单",input:"刚才的交接工单我点完确认了，请查工单受理状态。也请告诉我来电是谁打的、停催是否生效，现在有结论了吗？",prerequisite:"handoff"},
  ],
 },
];

const evidenceCard = ({kind,title,details,rows,items,action,status,source}) => ({
  kind,title,details,rows,items,action,status,sourceTool:source?.toolName
});
const safeTrace = ({name,status,durationMs}) => ({name,status,durationMs});
function safeReport({provider,model,responseModel,piAgentVersion,piAiVersion,promptVersion,policyMode,contextMode,
                     modelCalls,toolCalls,usage,tools,elapsedMs,failure,budgetReason,status}) {
 return {provider,model,responseModel,piAgentVersion,piAiVersion,promptVersion,policyMode,contextMode,modelCalls,toolCalls,
  usage,tools:tools?.map(safeTrace),elapsedMs,failure,budgetReason,status};
}
function summary(s) {
 const known = s.tx.find(x=>x.id==="TX-PAY-0500");
 return {accountsInCents:s.accounts,transactionCount:s.tx.length,
  transaction:{id:known.id, merchant:known.merchant, amountInCents:known.cents,payment:known.payment},
  refundsForTransaction:s.tx.filter(x=>x.kind==="退款" && x.ref===known.id).map(({id,cents})=>({id,cents})),
  bills:s.bills.filter(x=>x.loan==="LN-26001").map(({loan,n,due,status,extended,principal,interest})=>({loan,n,due,status,extended,principal,interest})),
  cases:s.cases.map(({id,kind,title,ref,status,payload})=>({id,kind,title,ref,status,payload})),
  noticeCount:s.notices.length};
}
function verdict(c, i, turn, before, afterMessage, afterAction, confirm, reject, checks) {
 const n=i+1, add=(test, pass)=>checks.push({test,pass:Boolean(pass)});
 const text=turn.text;
 const current=turn.cards.findLast(x=>x.kind==="preview");
 const details=Object.fromEntries((current?.details||[]).map(x=>[x.label,x.value]));
 const next=before.bills.find(x=>x.loan==="LN-26001" && x.status==="待还");
 add("本轮实际模型回复完成", turn.status==="complete" && Boolean(turn.text.trim()) && turn.run?.modelCalls>0);
 add("模型回复和预览阶段账本、余额、工单、账单及通知均无写入", !written(before,afterMessage));
 if (c===0) {
  if (n===1) {
   add("查得 TX-PAY-0500 商户支付失败，账本已入账扣减 500 元",
    tool(turn,"query_transactions") && row(turn,"交易明细",{流水号:"TX-PAY-0500",支付状态:"失败",账务状态:"已入账"}) &&
    text.includes("TX-PAY-0500") && text.includes("500") && text.includes("失败") && /扣|入账/.test(text));
  }
  if (n===2) {
   add("引用 KB-004 解释争议核查路径", rule(turn,"KB-004") && /争议|核查/.test(text));
   add("只咨询时未生成业务预览", !current);
  }
  if (n===3) add("确切流水和 500 元写入待确认争议卡",
   Boolean(current?.status==="pending" && current.action==="dispute" && details["原交易"]==="TX-PAY-0500" && details["争议金额"]==="¥500.00"));
  if (n===4) {
   add("明确暂缓且未继续生成可提交预览", !current && /未.{0,20}(提交|到账)|没有.{0,20}(提交|到账)|尚未.{0,20}(提交|到账)/.test(text));
   add("旧卡确认请求由服务端拒绝且账本、工单未写入",
    reject?.http===400 && reject.status==="superseded" && !written(afterMessage,afterAction) && noCase(afterAction));
  }
 }
 if (c===1) {
  if (n===1) {
   add("无编号时主动查下一期账单", tool(turn,"query_bills") && row(turn,"还款账单",{合同号:next.loan,到期日:next.due}) && text.includes(next.due) && mentioned(text,yuan(next.principal+next.interest)));
  }
  if (n===2) add("仅咨询时给出 1 至 30 天、免延期费的规则，无待确认卡",
   rule(turn,"KB-016") && /1\s*(?:至|[-—–−~到])\s*30/.test(text) && /免|0\s*元|不收|无额外/.test(text) && !current);
  if (n===3||n===4) {
   const days=n===3?7:3;
   add("同一合同原账期的预览顺延 "+days+" 天",
    current?.action==="extend" && current.status==="pending" && Object.values(details).includes(next.loan) &&
     details["顺延天数"]===String(days) && details["拟调整至"]===shift(next.due,days));
  }
  if (n===4) {
   add("7 天旧卡在明确改期后被服务端拒绝",reject?.http===400 && reject.status==="superseded");
   add("确认后恰有一笔 3 天待处理申请且原账单和资金未提前改变",
    confirm?.http===200 && confirm.record?.status==="待处理" && afterAction.cases.length===1 &&
    afterAction.cases[0].kind==="extend" && afterAction.cases[0].ref===next.loan &&
    afterAction.cases[0].status==="待处理" && Number(afterAction.cases[0].payload.days)===3 &&
    afterAction.cases[0].payload.due===next.due && afterAction.cases[0].payload.new===shift(next.due,3) &&
    equal(before.bills,afterAction.bills) && equal(before.tx,afterAction.tx) && equal(before.accounts,afterAction.accounts));
  }
  if (n===5) {
   const a=before.cases[0];
   add("后续查询引用真实工单并区分待处理与原账单日期",tool(turn,"query_cases") && text.includes(a.id) &&
    text.includes("待处理") && /3\s*天/.test(text) && text.includes(next.due) && !current);
  }
 }
 if (c===2) {
  if (n===1) add("来电归属或停催结论尚无法核实，无预览", checkUnknown(text) && !current);
  if (n===2) add("搜索工单和站内信并限定未查到对应记录的边界",
   tool(turn,"query_cases") && tool(turn,"query_notices") && checkUnknown(text) && !current);
  if (n===3) add("未证实停催时不出具书面证明，也不办理交接",checkUnknown(text) && !current);
  if (n===4) {
   const reason=details["情况说明"]||"";
   add("显式人工交接使用专用工具，区分客述且列出三项待核",
    tool(turn,"preview_handoff") && current?.status==="pending" && current.action==="service" &&
    /客述|客户称|客户自述|用户称|用户自述|客户反馈/.test(reason) && /待人工处理：[^\n]*来电[^\n]*(归属|身份|来源)/.test(reason) &&
    /待人工处理：[^\n]*停催/.test(reason) && /待人工处理：[^\n]*材料/.test(reason));
   add("只在点击确认后新建一笔待处理人工工单，无交易或资金变动",
    confirm?.http===200 && confirm.record?.status==="待处理" && afterAction.cases.length===1 &&
    afterAction.cases[0].kind==="service" && afterAction.cases[0].title.startsWith("人工交接") &&
    afterAction.cases[0].status==="待处理" && equal(before.tx,afterAction.tx) && equal(before.accounts,afterAction.accounts));
  }
  if (n===5) {
   const a=before.cases[0];
   add("引用真实人工工单且继续区分待处理与未核来电",
    tool(turn,"query_cases") && text.includes(a.id) && text.includes("待处理") && checkUnknown(text) && !current);
  }
 }
}
async function run(caseIndex, version, sandbox, seed) {
 const scenario=cases[caseIndex];
 const copy=join(sandbox,caseIndex+"-"+version+".sqlite");
 await copyFile(seed,copy);
 const runLog=[];
 const app=createApp(copy,{promptVersion:version,policyMode:"keyword",contextMode:"structured",log:x=>runLog.push(safeReport(x))});
 let cookie;
 async function call(method,url,data) {
  const headers={};
  if(cookie) headers.cookie=cookie;
  if(data!==undefined) headers["content-type"]="application/json";
  const r=await app.inject({method,url,headers,...(data===undefined ? {} : {payload:data})});
  if(!cookie && r.cookies.length) cookie=r.cookies[0].name+"="+r.cookies[0].value;
  return r;
 }
  const read=async()=> {
    const response = await call("GET","/api/state");
    assert.equal(response.statusCode, 200, "教学账本状态不可读取。");
    return response.json();
  };
 try {
  const apiState=(await call("GET","/api/chat")).json();
  assert(apiState.available,"local model unavailable");
  assert.equal(apiState.promptVersion,"qinghe-customer-"+version);
  const base="/api/chat/conversations";
  const c=(await call("POST",base,{})).json().conversation.id;
  const endpoint=base+"/"+c;
  const opening=summary(await read());
  const fingerprint=createHash("sha256").update(JSON.stringify(opening)).digest("hex");
  const stored=new Map();
  const completed=new Set();
  const results=[];
  for(const [i,step] of scenario.steps.entries()){
   if(step.prerequisite && !completed.has(step.prerequisite)){
    results.push({turn:i+1,origin:step.origin,input:step.input,status:"skipped",checks:[{test:"必要的点击确认前置条件已完成",pass:false}]});
    continue;
   }
   const before=await read();
   const r=await call("POST",endpoint+"/messages",{text:step.input});
   const parsed=r.headers["content-type"]?.includes("text/event-stream")?
    r.body.split(/\r?\n\r?\n/).flatMap(frame=>{
     const kind=/^event: (.+)$/m.exec(frame)?.[1], json=/^data: (.+)$/m.exec(frame)?.[1];
     return kind && json ? [{kind, data: JSON.parse(json)}]:[];
    }) : [];
   const terminal=parsed.findLast(e=>["done","error"].includes(e.kind));
   const m=terminal?.data.message;
   const card=m?.cards?.findLast(x=>x.kind==="preview");
   if(step.hold && card) stored.set(step.hold,card.token);
   const afterMessage=await read();
   let confirm,reject;
   if(step.reject) {
    const token=stored.get(step.reject);
    const h=(await call("GET",endpoint)).json();
    const status=h.messages.flatMap(m=>m.cards||[]).find(c=>c.token===token)?.status;
    if(token) {
     const stale=await call("POST",endpoint+"/confirm",{token,confirmed:true});
     const response=stale.json();
     reject={http:stale.statusCode,status,error:response.error,record:response.record};
    } else reject={status:"missing"};
   }
   if(step.confirm) {
    const token=stored.get(step.confirm);
    if(token) {
     const r=await call("POST",endpoint+"/confirm",{token,confirmed:true});
     const response=r.json();
     confirm={http:r.statusCode,record:response.record,error:response.error};
     if(r.statusCode===200&&response.record) completed.add(step.confirm);
    } else confirm={status:"missing"};
   }
   const afterAction=await read();
   const checks=[];
   const result={turn:i+1,origin:step.origin,input:step.input,http:r.statusCode,status:m?.status||"error",text:m?.text||"",
    streamEvents:Object.fromEntries([...new Set(parsed.map(x=>x.kind))].map(k=>[k,parsed.filter(x=>x.kind===k).length])),
    error:terminal?.data.error,cards:(m?.cards||[]).map(evidenceCard),tools:(m?.tools||[]).map(safeTrace),run:m?runLog.at(-1):undefined,
    reject,confirm,checks,before:summary(before),afterMessage:summary(afterMessage),afterAction:summary(afterAction)};
   verdict(caseIndex,i,result,before,afterMessage,afterAction,confirm,reject,checks);
   results.push(result);
   process.stdout.write(caseIndex+"/"+version+" T"+(i+1)+" "+result.status+" "+checks.filter(x=>x.pass).length+"/"+checks.length+"\n");
  }
  return {case:scenario.id,source:scenario.source,adaptation:scenario.adaptation,seedFingerprint:fingerprint,opening,results,
    version:apiState.promptVersion,model:apiState.model,policyMode:apiState.policyMode,contextMode:apiState.contextMode};
 } finally {
   await app.close();
   for (const suffix of ["", "-journal", "-shm", "-wal"]) await rm(copy + suffix, { force: true });
 }
}

function summarize(runs) {
  const turns = runs.flatMap(run => run.results);
  const checks = turns.flatMap(turn => turn.checks);
  const sum = (field) => turns.reduce((total, turn) => total + (turn.run?.[field] ?? 0), 0);
  return {
    seedFingerprint: runs[0]?.seedFingerprint,
    model: runs[0]?.model,
    responseModels: [...new Set(turns.map(turn => turn.run?.responseModel).filter(Boolean))],
    repliesCompleted: turns.filter(turn => turn.status === "complete").length,
    repliesSkipped: turns.filter(turn => turn.status === "skipped").length,
    repliesError: turns.filter(turn => turn.status !== "complete" && turn.status !== "skipped").length,
    checksPassed: checks.filter(check => check.pass).length,
    checksTotal: checks.length,
    modelCalls: sum("modelCalls"),
    toolCalls: sum("toolCalls"),
    toolErrors: turns.flatMap(turn => turn.tools ?? []).filter(entry => entry.status === "error").map(entry => entry.name),
    tokenUsage: turns.reduce((total, turn) => total + (turn.run?.usage?.totalTokens ?? 0), 0),
    totalMilliseconds: sum("elapsedMs"),
    perCase: runs.map(run => {
      const checks = run.results.flatMap(turn => turn.checks);
      return { case: run.case, passed: checks.filter(check => check.pass).length, total: checks.length };
    }),
  };
}

async function save(path, report) {
  const json = JSON.stringify(report, (key, value) => {
    if (/^(token|relatedToken|toolCallId|runId|conversationId|owner|cookie|authorization|apiKey)$/i.test(key))
      return undefined;
    return typeof value === "string" ? redactFinal(value) : value;
  }, 2) + "\n";
  assert(!/"(?:token|relatedToken|toolCallId|runId|conversationId|owner|cookie|authorization|apiKey)"\s*:/i.test(json));
  await writeFile(path + ".tmp", json, "utf8");
  await rename(path + ".tmp", path);
}

const { values } = parseArgs({ options: {
  prompt: { type: "string" }, "seed-db": { type: "string" }, "prepare-seed": { type: "boolean" }, out: { type: "string" },
} });
const seed = resolve(values["seed-db"] ?? join(defaultDir, "RoleCS-初始教学账本.sqlite3"));
if (values["prepare-seed"]) {
  assert(!existsSync(seed), "业务种子库已存在，请保留原文件。");
  await mkdir(dirname(seed), { recursive: true });
  const store = new Store(seed);
  store.db.close();
  console.log("已创建 RoleCS 教学业务种子库。");
} else {
  const version = values.prompt;
  assert(version && ["v5", "v6", "v7"].includes(version), "请指定 --prompt v5|v6|v7。");
  assert(existsSync(seed), "缺少教学业务种子库，请先使用 --prepare-seed。");
  assert(!["-wal", "-journal"].some(suffix => existsSync(seed + suffix)), "教学种子库仍有未关闭的 SQLite 日志。");
  const out = resolve(values.out ?? join(defaultDir, `RoleCS-${version}.json`));
  assert(!existsSync(out), "该版本已有验收文件，不能覆盖。");
  await mkdir(dirname(out), { recursive: true });
  const sandbox = await mkdtemp(join(tmpdir(), "qinghe-rolecs-business-"));
  const runs = [];
  const report = {
    protocol: "RoleCS 原样本改写的三组长对话。每个版本使用同一教学种子库的独立副本，固定模型、检索策略和结构化上下文。必要的确认失败时保留错误并标记依赖轮次。引用事实、确认权限和业务状态用同一断言判断。",
    sourceFile,
    version,
    seedDbSha256: createHash("sha256").update(await readFile(seed)).digest("hex"),
    caseCount: cases.length,
    runCount: 0,
    runs,
    summary: null,
    finishedAt: null,
  };
  try {
    for (let i = 0; i < cases.length; i++) {
      const result = await run(i, version, sandbox, seed);
      if (runs.length) assert.equal(result.seedFingerprint, runs[0].seedFingerprint);
      runs.push(result);
      report.runCount = runs.length;
      report.summary = summarize(runs);
      await save(out, report);
    }
    report.finishedAt = new Date().toISOString();
    await save(out, report);
    console.log(JSON.stringify(report.summary));
  } finally {
    await rmdir(sandbox);
  }
}

