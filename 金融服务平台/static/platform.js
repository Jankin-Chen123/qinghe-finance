"use strict";
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const cash = (v) =>
  "¥" +
  (v / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
$(".navcap").textContent = "工作台";
const nav = [
  ["home", "◫", "总览"],
  ["account", "▤", "账户"],
  ["loan", "▥", "贷款"],
  ["product", "◒", "投资"],
  ["risk", "◇", "安全"],
  ["service", "▣", "工单"],
  ["reward", "✧", "权益"],
  ["plan", "▦", "规划"],
  ["knowledge", "▧", "业务知识库"],
  ["tech", "⚙", "技术支持"],
];
let S,
  page = "home",
  modalContext = null,
  requesting = false;
const labels = { main: "日常账户", reserve: "储备账户" };
const btn = (name, act, cl = "btn", val = "") =>
  '<button class="' +
  cl +
  '" data-do="' +
  esc(act) +
  '" data-val="' +
  esc(val) +
  '">' +
  esc(name) +
  "</button>";
const op = (a, v = "", cl = "btn") => btn(S.actions[a], a, cl, v);
const go = (p, name = "查看全部") => btn(name, "go", "linkbtn", p);
const tag = (v, w = false) =>
  '<span class="pill ' + (w ? "warn" : "") + '">' + esc(v) + "</span>";
const box = (title, content, extra = "") =>
  '<section class="panel"><div class="panelhead"><h2>' +
  esc(title) +
  "</h2>" +
  extra +
  "</div>" +
  content +
  "</section>";
const heading = (title, sub) =>
  '<div class="intro"><div><h1>' +
  esc(title) +
  "</h1><p>" +
  esc(sub) +
  '</p></div><span class="stamp">' +
  esc(S.today) +
  " · 教学账户</span></div>";
const metric = (name, v, desc) =>
  '<div class="metric"><small>' +
  esc(name) +
  "</small><strong>" +
  esc(v) +
  "</strong><em>" +
  esc(desc) +
  "</em></div>";
const kv = (o) =>
  '<dl class="kv">' +
  Object.entries(o)
    .map(([k, v]) => "<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>")
    .join("") +
  "</dl>";
const stack = (a, b, v) =>
  '<div class="stack"><div><b>' +
  esc(a) +
  "</b><small>" +
  esc(b) +
  "</small></div>" +
  v +
  "</div>";
const empty = (t) => '<div class="empty">' + esc(t) + "</div>";
const table = (hs, rs) =>
  rs.length
    ? '<div class="tablewrap"><table><thead><tr>' +
      hs.map((x) => "<th>" + esc(x) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rs
        .map(
          (r) => "<tr>" + r.map((x) => "<td>" + x + "</td>").join("") + "</tr>",
        )
        .join("") +
      "</tbody></table></div>"
    : empty("暂无符合条件的记录");
function route(p) {
  if (location.hash === "#" + p) {
    render();
    return;
  }
  location.hash = p;
}
function routeState() {
  page = nav.some((x) => x[0] === location.hash.slice(1))
    ? location.hash.slice(1)
    : "home";
  $("#side").classList.remove("open");
  render();
}
async function api(path, body) {
  const opt =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  const r = await fetch("/api/" + path, opt);
  const d = await r.json();
  if (!r.ok) throw Error(d.error || "暂时无法完成请求");
  return d;
}
async function refresh() {
  const previousRole = S?.role;
  S = await api("state");
  render();
  if (S.role !== previousRole) document.dispatchEvent(new Event("qinghe:rolechange"));
}
function pop(title, html) {
  $("#dialogTitle").textContent = title;
  $("#dialogBody").innerHTML = html;
  if (!$("#modal").open) $("#modal").showModal();
  $("#dialogBody").scrollTop = 0;
}
function toast(msg) {
  $("#toast").textContent = msg;
  $("#toast").style.display = "block";
  setTimeout(() => ($("#toast").style.display = "none"), 2400);
}
function ledger(list, short = false) {
  return table(
    short
      ? ["交易事项", "入账日期", "金额", ""]
      : ["交易事项", "账户", "入账日期", "金额", "商户状态", ""],
    list.map((t) => {
      const plus = t.cents > 0,
        ico = plus ? "↙" : "↗";
      const title =
        '<div class="txlabel"><i class="txicon ' +
        (plus ? "" : "warm") +
        '">' +
        ico +
        "</i><div><strong>" +
        esc(t.label) +
        "</strong><small>" +
        esc(t.merchant || t.ref) +
        "</small></div></div>";
      const amt =
        '<b class="num ' +
        (plus ? "plus" : "") +
        '">' +
        (plus ? "+" : "−") +
        cash(Math.abs(t.cents)) +
        "</b>";
      const detail = btn("详情", "tx", "linkbtn", t.id);
      return short
        ? [title, esc(t.at.slice(5, 10)), amt, detail]
        : [
            title,
            esc(labels[t.acct]),
            esc(t.at.replace("T", " ")),
            amt,
            tag(t.payment, t.payment === "失败"),
            detail,
          ];
    }),
  );
}
function billList() {
  return S.bills
    .filter((b) => b.status === "待还")
    .sort((a, b) => a.due.localeCompare(b.due) || a.n - b.n);
}
function home() {
  const bal = S.accounts.main + S.accounts.reserve,
    inv = S.lots.reduce((a, b) => a + b.cents, 0),
    b = billList()[0],
    pending = S.cases.filter((x) => x.status === "待处理").length;
  const quick = [
    ["⇄", "账户互转", "transfer"],
    ["▤", "还款计划", "go", "loan"],
    ["◒", "产品申购", "buy"],
    ["▧", "交易回单", "receipt"],
    ["◇", "交易争议", "dispute"],
    ["▣", "服务工单", "go", "service"],
  ];
  return (
    heading("工作台总览", "林禾，欢迎回来。以下是你的账户与业务动态。") +
    '<div class="hero-grid"><section class="balance-card"><h2>账户总资产</h2><div class="big"><small>¥</small>' +
    cash(bal + inv).slice(1) +
    '</div><span class="unit">人民币 CNY · 含现金与持仓</span><div class="chartbox"><canvas id="trend" aria-label="近三十天现金余额趋势"></canvas></div><div class="axis"><span>近 30 天</span><span>现金余额走势</span><span>今天</span></div></section>' +
    box(
      "快捷办理",
      '<div class="quick">' +
        quick
          .map(
            ([i, t, a, v]) =>
              '<button data-do="' +
              a +
              '" data-val="' +
              (v || "") +
              '"><i>' +
              i +
              "</i>" +
              t +
              "</button>",
          )
          .join("") +
        "</div>",
    ) +
    "</div>" +
    '<div class="metrics">' +
    metric("可用现金", cash(bal), "日常账户与储备账户合计") +
    metric("投资持仓", cash(inv), "按教学产品净值计价") +
    metric("待处理服务", pending + " 件", "申请、争议与人工服务") +
    '</div><div class="columns">' +
    box("近期交易", ledger(S.tx.slice(0, 5), true), go("account")) +
    box(
      "下一期待还",
      b
        ? '<div class="billcall">' +
            tag(b.due < S.today ? "已逾期" : "待还款", b.due < S.today) +
            "<strong>" +
            cash(b.principal + b.interest) +
            '</strong><span class="subtle">到期日 ' +
            esc(b.due) +
            "</span></div>" +
            stack(
              "青禾周转贷",
              "第 " + b.n + " 期 · " + b.loan,
              op("repay", b.loan, "soft"),
            )
        : empty("当前没有待还账单"),
      go("loan", "合同详情"),
    ) +
    "</div>"
  );
}
function chart() {
  const c = $("#trend");
  if (!c) return;
  const w = c.clientWidth,
    h = c.clientHeight;
  if (!w || !h) return;
  const ratio = window.devicePixelRatio || 1;
  c.width = w * ratio;
  c.height = h * ratio;
  const ctx = c.getContext("2d");
  ctx.scale(ratio, ratio);
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(S.today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - i);
    const day = d.toISOString().slice(0, 10);
    series.push(
      S.tx.reduce((s, x) => s + (x.at.slice(0, 10) <= day ? x.cents : 0), 0),
    );
  }
  const lo = Math.min(...series),
    hi = Math.max(...series),
    points = series.map((v, i) => [
      2 + ((w - 5) * i) / 29,
      h - 10 - ((h - 20) * (v - lo)) / Math.max(hi - lo, 1),
    ]);
  ctx.strokeStyle = "#ffffff20";
  ctx.lineWidth = 1;
  for (const y of [0.25, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(0, h * y);
    ctx.lineTo(w, h * y);
    ctx.stroke();
  }
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = "#c6e79f";
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  let g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#a5d68750");
  g.addColorStop(1, "#a5d68703");
  ctx.fillStyle = g;
  ctx.fill();
}
function account() {
  return (
    heading("账户与交易", "核对资金流向、管理账户设置，并从原交易发起核查。") +
    '<div class="metrics">' +
    metric("日常账户", cash(S.accounts.main), "尾号 6218") +
    metric("储备账户", cash(S.accounts.reserve), "尾号 0962") +
    metric(
      "日转出限额",
      cash(S.settings.limit),
      S.settings.freeze ? "支出保护已开启" : "日常账户可正常支出",
    ) +
    "</div>" +
    box(
      "账户管理",
      '<div class="rowbtns">' +
        ["transfer", "limit", "subscription", "contact", "receipt"]
          .map((a) => op(a))
          .join("") +
        "</div>" +
        stack(
          "会员自动续费",
          S.settings.subscription ? "已开启 · 每期 29 元" : "已关闭",
          tag(S.settings.subscription ? "已开启" : "已关闭"),
        ) +
        stack("紧急联系人", S.settings.contact, ""),
    ) +
    box(
      "交易明细",
      '<div class="filters"><input id="txFilter" placeholder="搜索流水号、商户或交易类型" aria-label="筛选流水"><select id="txDir" aria-label="收支方向"><option value="">全部方向</option><option value="in">收入</option><option value="out">支出</option></select></div><div id="txTable">' +
        ledger(S.tx) +
        "</div>",
    ) +
    box(
      "我的回单",
      S.receipts.length
        ? S.receipts
            .map((r) =>
              stack(
                r.id,
                r.tx,
                btn("打开回单", "showReceipt", "linkbtn", r.id),
              ),
            )
            .join("")
        : empty("生成后的交易回单会保存在这里"),
    )
  );
}
function loan() {
  const open = billList();
  return (
    heading("贷款与还款", "查看合同和每期账单，核对试算结果后再办理。") +
    '<div class="metrics">' +
    metric(
      "剩余本金",
      cash(open.reduce((n, b) => n + b.principal, 0)),
      "所有未还期次",
    ) +
    metric("代扣授权", S.settings.autopay ? "已开启" : "未开启", "日常账户") +
    metric("还款提醒", S.settings.reminder + " 天前", "到期检查时生成站内信") +
    "</div>" +
    box(
      "信贷服务",
      '<div class="rowbtns">' +
        ["apply_loan", "autopay", "reminder", "run_due"]
          .map((a) => op(a))
          .join("") +
        "</div>",
    ) +
    S.loans
      .map((l) => {
        const bills = S.bills.filter((x) => x.loan === l.id),
          due = bills.find((x) => x.status === "待还");
        return box(
          "青禾周转贷 · " + l.id,
          '<p class="muted">合同本金 ' +
            cash(l.principal) +
            "　固定年利率 4.8%　等额本金　条款 v1.0</p>" +
            table(
              ["期次", "到期日", "本金", "利息", "状态"],
              bills.map((b) => [
                String(b.n),
                esc(b.due),
                cash(b.principal),
                cash(b.interest),
                tag(
                  b.status === "待还" && b.due < S.today ? "已逾期" : b.status,
                ),
              ]),
            ) +
            (due
              ? '<div class="rowbtns">' +
                ["repay", "extend", "settle"].map((a) => op(a, l.id)).join("") +
                "</div>"
              : ""),
        );
      })
      .join("")
  );
}
function products() {
  return (
    heading("产品与持仓", "比较教学产品条款，查看每批持仓的可赎回日。") +
    '<div class="cards">' +
    S.products
      .map(
        (p) =>
          '<article class="itemcard">' +
          tag(p.risk) +
          "<h3>" +
          esc(p.name) +
          '</h3><strong class="rate">' +
          p.rate +
          "</strong><small>演示参考年化</small><p>" +
          esc(p.desc) +
          "<br>起购金额 " +
          cash(p.min) +
          " · 教学净值 ¥1.00</p>" +
          op("buy", p.id, "primary") +
          "</article>",
      )
      .join("") +
    "</div>" +
    box(
      "我的持仓",
      table(
        ["持仓批次", "产品", "价值 / 份额净值 1 元", "可赎回日", "操作"],
        S.lots.map((l) => [
          esc(l.id),
          esc(S.products.find((p) => p.id === l.product).name),
          cash(l.cents),
          esc(l.unlock),
          l.unlock <= S.today ? op("redeem", l.product) : tag("持有期内", true),
        ]),
      ),
    ) +
    box(
      "保险与储蓄",
      stack(
        "教学保障计划",
        "保单 INS-26001 · 演示保障期内 · 保单资料与理赔材料由专员核对",
        btn("咨询理赔", "service", "btn", "保险保障与理赔"),
      ) +
        stack(
          "储备账户",
          cash(S.accounts.reserve) + " · 日常与储备账户可互转",
          op("transfer"),
        ),
    )
  );
}
function disputeState(id) {
  if (S.tx.some((t) => t.kind === "退款" && t.ref === id)) return "退款已入账";
  if (
    S.cases.some(
      (c) => c.kind === "dispute" && c.ref === id && c.status === "待处理",
    )
  )
    return "已受理，等待核查";
  return "可提交争议核查";
}
function risk() {
  const alerts = S.tx.filter((t) => t.payment === "失败" && t.cents < 0);
  return (
    heading("风险与安全", "核对账户保护状态、教学信用记录与设备信息。") +
    '<div class="metrics">' +
    metric("账户核验", "已核验", "本机预置教学身份 · 林禾") +
    metric(
      "支出保护",
      S.settings.freeze ? "已开启" : "未开启",
      "覆盖日常账户主动支出",
    ) +
    metric("信用摘要", "685 分", "教学样本 · 非外部征信数据") +
    "</div>" +
    box(
      "风险检查",
      alerts
        .map((t) =>
          stack(
            t.label + " · " + disputeState(t.id),
            t.id + " · 商户反馈失败，账本已记录扣款",
            btn("核对流水", "tx", "btn", t.id),
          ),
        )
        .join("") +
        stack("日常账户支出保护", "切换后可回查实际状态", op("freeze")) +
        stack(
          "教学登录设备",
          "本机浏览器 · 预置设备 DEV-01",
          btn("反馈异常", "service", "btn", "登录设备核验"),
        ) +
        stack(
          "来电身份与隐私授权",
          "模拟经办员 QH-001 · 通过工单号核实联系记录",
          go("knowledge", "查规则"),
        ),
    )
  );
}
function service() {
  const staff = S.role === "staff";
  return (
    heading(
      staff ? "教学经办台" : "服务中心",
      staff
        ? "处理教学客户的申请，核准后可回查账本变化。"
        : "查看申请、争议与工单的受理记录和后续进度。",
    ) +
    box(
      "服务办理",
      '<div class="rowbtns">' +
        op("service", "", "primary") +
        op("appointment") +
        op("dispute") +
        (staff ? "" : '<button class="btn" type="button" data-chat-open aria-haspopup="dialog">咨询 AI 客服</button>') +
        btn(staff ? "切回客户视图" : "进入教学经办台", "role", "soft") +
        "</div>",
    ) +
    box(
      "服务记录",
      S.cases.length
        ? table(
            ["事项", "关联对象", "状态", "受理时间", ""],
            S.cases.map((c) => [
              esc(c.title) + "<small>" + esc(c.id) + "</small>",
              esc(c.ref || "—"),
              tag(c.status, c.status === "待处理"),
              esc(c.at.replace("T", " ")),
              btn(staff ? "查看与处理" : "查看进度", "case", "linkbtn", c.id),
            ]),
          )
        : empty("目前没有工单。可登记服务，或从原交易发起费用争议。"),
    )
  );
}
function reward() {
  return (
    heading("会员与权益", "查看积分余额、兑换记录及续费安排。") +
    '<div class="metrics">' +
    metric("可用积分", S.settings.points, "可用于兑换体验券") +
    metric("已兑换", S.vouchers.length + " 张", "教学商户券") +
    metric(
      "会员续费",
      S.settings.subscription ? "已开启" : "已关闭",
      "每期 29 元",
    ) +
    "</div>" +
    box(
      "会员权益",
      stack(
        "青禾商户体验券",
        "每张 300 积分，兑换后记录券号",
        op("reward", "", "primary"),
      ) +
        stack("会员续费", "管理后续会员续费安排", op("subscription")) +
        stack("服务调研", "可自愿提交 1 至 5 分评价", op("feedback")),
    ) +
    box(
      "兑换记录",
      table(
        ["券号", "领取时间"],
        S.vouchers.map((v) => [esc(v.id), esc(v.at.replace("T", " "))]),
      ),
    )
  );
}
function planning() {
  return (
    heading("财务规划", "按你的模拟收入、支出和债务条件试算。") +
    box(
      "预算与还款排序",
      "<p>输入两笔债务及年利率，优先分配到利率较高的一笔，并保留三个月必要开支的储备目标作为参考。</p>" +
        op("plan", "", "primary"),
    ) +
    box(
      "规划服务",
      stack(
        "困难支持与还款安排",
        "查看当前合同并试算延期费用和日期",
        go("loan", "查看账单"),
      ) +
        stack(
          "税务与传承咨询",
          "登记问题和预约时段，由教学顾问答复",
          op("appointment"),
        ),
    )
  );
}
function knowledge() {
  return (
    heading("业务知识库", "按业务域检索 50 类教学规则、办理方式及适用场景。") +
    box(
      "检索规则",
      '<div class="filters"><input id="kbFilter" aria-label="搜索规则" placeholder="搜索场景、功能或条款"><select id="kbGroup" aria-label="业务域"><option value="">全部业务域</option>' +
        S.groups
          .map((s, i) => '<option value="' + i + '">' + esc(s) + "</option>")
          .join("") +
        '</select></div><div id="kbResults"></div>',
    )
  );
}
function kbResults() {
  const q = ($("#kbFilter")?.value || "").trim(),
    grp = $("#kbGroup")?.value || "";
  const found = S.scenes.filter(
    (s) =>
      (grp === "" || String(s.group) === grp) &&
      [s.id, s.name, s.policy].join("").includes(q),
  );
  $("#kbResults").innerHTML =
    '<p class="subtle">共 ' +
    found.length +
    ' 项</p><div class="listgrid">' +
    found
      .map(
        (s) =>
          '<article class="itemcard"><small>' +
          esc(S.groups[s.group]) +
          " · " +
          esc(s.id) +
          " · v" +
          s.version +
          "</small><h3>" +
          esc(s.name) +
          "</h3><p>" +
          esc(s.policy) +
          '</p><div class="rowbtns">' +
          s.actions.map((a) => op(a, a === "service" ? s.name : "")).join("") +
          "</div></article>",
      )
      .join("") +
    "</div>";
}
function tech() {
  return (
    heading("技术支持", "按故障位置核查最近记录，也可以提交技术工单。") +
    box(
      "故障排查",
      S.scenes
        .filter((s) => s.group === 7)
        .map((s) =>
          stack(s.name, s.policy, btn("登记故障", "service", "btn", s.name)),
        )
        .join(""),
    ) +
    box(
      "上次提交核对",
      stack(
        "资金或支付问题",
        "查看原始流水与商户状态",
        go("account", "查交易"),
      ) + stack("申请与材料", "查受理号和服务时间线", go("service", "查工单")),
    )
  );
}
const pages = {
  home,
  account,
  loan,
  product: products,
  risk,
  service,
  reward,
  plan: planning,
  knowledge,
  tech,
};
function render() {
  if (!S) return;
  const label = nav.find((x) => x[0] === page)[2];
  $("#nav").innerHTML = nav
    .map(
      ([p, i, t]) =>
        '<a class="' +
        (p === page ? "sel " : "") +
        (p === "knowledge" ? "sep" : "") +
        '" href="#' +
        p +
        '"><span class="icon">' +
        i +
        "</span>" +
        t +
        "</a>",
    )
    .join("");
  $("#crumb").textContent = label;
  $("#noticeCount").textContent = S.notices.length;
  $("#main").innerHTML = pages[page]();
  if (page === "home") requestAnimationFrame(chart);
  if (page === "knowledge") kbResults();
  document.title = label + " · 青禾金融";
}
