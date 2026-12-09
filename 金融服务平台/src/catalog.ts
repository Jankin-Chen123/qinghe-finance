export const groups = [
  "账户与资金",
  "信贷与还款",
  "产品与理财",
  "风控与隐私",
  "争议与服务",
  "营销与权益",
  "规划与咨询",
  "线上技术支持",
];

export const scenes = [
  {
    id: "KB-001",
    group: 0,
    name: "余额与可用资金",
    policy:
      "账户列表分别展示日常账户和储备账户。总资产包含现金与理财持仓，贷款列为单独负债。",
    actions: ["transfer"],
    version: "1.0",
  },
  {
    id: "KB-002",
    group: 0,
    name: "账单流水与交易明细",
    policy:
      "交易明细可按关键字或收支方向筛选。点开明细可查看订单状态、入账状态和关联工单。",
    actions: ["receipt"],
    version: "1.0",
  },
  {
    id: "KB-003",
    group: 0,
    name: "转账、支付与到账核对",
    policy:
      "两个教学账户可互转，按日常账户的单日限额校验。支付状态与账务是否入账分别保存。",
    actions: ["transfer", "dispute"],
    version: "1.0",
  },
  {
    id: "KB-004",
    group: 0,
    name: "费用争议、重复扣款与退款",
    policy:
      "选取一条已入账的商户扣款提交争议。同一笔扣款只保留一个待核查单，审核同意后才生成退款流水。",
    actions: ["dispute"],
    version: "1.0",
  },
  {
    id: "KB-005",
    group: 0,
    name: "账户权限、限额与共管",
    policy:
      "日常账户的日转出限额可在 100 至 50,000 元之间设置。涉及共管人权限的事项登记人工核验。",
    actions: ["limit", "service"],
    version: "1.0",
  },
  {
    id: "KB-006",
    group: 0,
    name: "账户资料、换绑与销户",
    policy:
      "更换绑定方式或销户需登记服务申请，由经办人员核验未结清合同与持仓后答复。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-007",
    group: 0,
    name: "对账单、回单与证明",
    policy:
      "已入账交易可以生成回单。回单关联原流水，保留金额、交易对象和生成时间，可查看并打印。",
    actions: ["receipt"],
    version: "1.0",
  },
  {
    id: "KB-008",
    group: 0,
    name: "信用卡分期与卡片服务",
    policy:
      "信用卡挂失和信用卡分期通过人工受理。提交时写明目标卡片与业务类型，后续以工单答复为准。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-009",
    group: 0,
    name: "收费项目、订阅与续费管理",
    policy:
      "教学会员每期 29 元。关闭自动续费影响未来续费安排，历史扣款有异议时另选原交易提交争议。",
    actions: ["subscription", "dispute"],
    version: "1.0",
  },
  {
    id: "KB-010",
    group: 0,
    name: "取现、提现与预授权占款",
    policy:
      "日常账户的现金提取、占款解除均通过人工核查，需写明金额和对应订单号。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-011",
    group: 0,
    name: "通知订阅与送达记录",
    policy:
      "站内信记录业务事件编号和生成时间。还款提醒的提前天数和会员续费开关可分别设置。",
    actions: ["reminder"],
    version: "1.0",
  },
  {
    id: "KB-012",
    group: 0,
    name: "紧急联系人维护",
    policy: "可为当前教学账户设置一名模拟联系人，保存称呼和关系即可。",
    actions: ["contact"],
    version: "1.0",
  },
  {
    id: "KB-013",
    group: 1,
    name: "贷款产品、定价与准入",
    policy:
      "教学周转贷年利率 4.8%，单次可申请 1,000 至 50,000 元，支持 3、6、12 期等额本金。资质由模拟审核确认。",
    actions: ["apply_loan"],
    version: "1.0",
  },
  {
    id: "KB-014",
    group: 1,
    name: "贷款申请、材料与审批放款",
    policy:
      "提交时填写模拟用途。申请进入待审核，核准后生成合同、按月还款计划和放款流水。",
    actions: ["apply_loan"],
    version: "1.0",
  },
  {
    id: "KB-015",
    group: 1,
    name: "当期账单与还款计划",
    policy:
      "按最早到期顺序结清单期账单。利息按期初未还本金乘以年利率的十二分之一计算，到分四舍五入。",
    actions: ["repay"],
    version: "1.0",
  },
  {
    id: "KB-016",
    group: 1,
    name: "延期、分期与协商还款",
    policy:
      "下一期可申请顺延 1 至 30 天，每期至多一次。试算显示新到期日，模拟规则免延期费，其余未还期次同步顺延。",
    actions: ["extend"],
    version: "1.0",
  },
  {
    id: "KB-017",
    group: 1,
    name: "提前还款与结清",
    policy:
      "提前结清金额为剩余本金加最早未还一期利息，无违约金。成功后生成扣款流水，所有未还期次关闭。",
    actions: ["settle"],
    version: "1.0",
  },
  {
    id: "KB-018",
    group: 1,
    name: "逾期记录、费用与减免",
    policy:
      "超过到期日的未还期次显示逾期。教学合同不额外计罚息，费用异议和困难减免由服务工单受理。",
    actions: ["service", "repay"],
    version: "1.0",
  },
  {
    id: "KB-019",
    group: 1,
    name: "自动还款与扣款账户",
    policy:
      "可开关日常账户的代扣授权。到期后在信贷页运行模拟扣款，逐笔核验余额并留下记录。",
    actions: ["autopay", "run_due"],
    version: "1.0",
  },
  {
    id: "KB-020",
    group: 1,
    name: "还款提醒设置",
    policy:
      "可选到期前 1、3、7 天。执行到期检查时，提醒期内每笔账单最多生成一条站内提醒。",
    actions: ["reminder", "run_due"],
    version: "1.0",
  },
  {
    id: "KB-021",
    group: 1,
    name: "合同、条款与利率变更",
    policy:
      "每份合同固定年利率并保留条款版本。可在合同计划中核对费率；条款争议可以引用合同编号建单。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-022",
    group: 2,
    name: "理财产品筛选与风险收益比较",
    policy:
      "产品列出风险级别、演示参考年化、最低申购金额和最短持有期。参考年化只用于比较。",
    actions: ["buy"],
    version: "1.0",
  },
  {
    id: "KB-023",
    group: 2,
    name: "申购、定投与持仓",
    policy:
      "两款教学基金按固定净值 1 元记份额，申购后产生持仓批次与扣款。定投签约交由专员受理。",
    actions: ["buy", "service"],
    version: "1.0",
  },
  {
    id: "KB-024",
    group: 2,
    name: "赎回与资金流动性",
    policy:
      "仅可赎回已过持有期的批次。模拟赎回按净值 1 元即时入账，按购入时间从早到晚扣减份额。",
    actions: ["redeem"],
    version: "1.0",
  },
  {
    id: "KB-025",
    group: 2,
    name: "存款与储蓄产品",
    policy:
      "储备账户用于存放备用金，可由日常账户转入。定期存款配置及提前支取条件可登记咨询。",
    actions: ["transfer", "service"],
    version: "1.0",
  },
  {
    id: "KB-026",
    group: 2,
    name: "保险保障与理赔",
    policy:
      "教学保障计划可查保单摘要。理赔需说明事件和保单号，登记后由模拟专员答复理赔材料。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-027",
    group: 3,
    name: "异常交易、盗刷与止付",
    policy:
      "发现异常，可暂停日常账户的主动转出、还款、申购和自动代扣，入账仍可接收；争议办理单独留痕。",
    actions: ["freeze", "dispute"],
    version: "1.0",
  },
  {
    id: "KB-028",
    group: 3,
    name: "身份核验与认证方式",
    policy:
      "本机教学台预置单一已核验客户。涉及补充身份资料时只使用模拟资料，可登记核验工单。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-029",
    group: 3,
    name: "征信与信用记录",
    policy:
      "风控页展示本地模拟信用摘要。记录异议可以申请人工复核，回复保留在原工单。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-030",
    group: 3,
    name: "隐私、加密与数据授权",
    policy:
      "交易、申请和联系偏好保存在当前机器的 SQLite 数据库。教学演示请使用虚构信息。数据授权异议可登记。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-031",
    group: 3,
    name: "登录安全与设备管理",
    policy:
      "风控页展示预置教学设备和记录来源。可登记设备异常调查，或暂停日常账户支出。",
    actions: ["freeze", "service"],
    version: "1.0",
  },
  {
    id: "KB-032",
    group: 3,
    name: "核验来电客服与官方渠道",
    policy:
      "当前平台经办标识为 QH-001。可在服务中心核对实际工单号和处理记录，并提交来电核验事项。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-033",
    group: 4,
    name: "投诉、催办与人工交接",
    policy:
      "服务申请生成唯一受理号，可查看时间线、追加说明、撤回待办事项，或进入教学经办台处理。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-034",
    group: 4,
    name: "催收争议与联系偏好",
    policy:
      "可提供合同编号、联系时间和期望联系方式，交由经办台核对并书面答复。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-035",
    group: 4,
    name: "补偿、赔付与复核",
    policy:
      "登记服务承诺和异议依据。经办答复以时间线为准，原交易退款须通过专用交易争议流程执行。",
    actions: ["service", "dispute"],
    version: "1.0",
  },
  {
    id: "KB-036",
    group: 4,
    name: "发票、报销与材料",
    policy:
      "开票或报销材料通过服务中心受理，登记原单号和资料说明。个人账户交易可另行生成交易回单。",
    actions: ["service", "receipt"],
    version: "1.0",
  },
  {
    id: "KB-037",
    group: 4,
    name: "书面说明、协议副本与电子回执",
    policy:
      "交易回单可以重复打开并打印；合同副本、书面说明请求可关联已有合同或工单。",
    actions: ["receipt", "service"],
    version: "1.0",
  },
  {
    id: "KB-038",
    group: 4,
    name: "回访、回电与处理时限",
    policy:
      "预约时保存联系时段和事项，预约状态与经办答复分别记录。本站内模拟回访仅记录办理结果。",
    actions: ["appointment", "service"],
    version: "1.0",
  },
  {
    id: "KB-039",
    group: 4,
    name: "网点、柜台与顾问预约",
    policy:
      "开放未来 1 至 30 天的三个预约时段，同一客户同一时段最多一个有效预约。",
    actions: ["appointment"],
    version: "1.0",
  },
  {
    id: "KB-040",
    group: 5,
    name: "活动、费率优惠与资格",
    policy:
      "教学会员可用 300 积分兑换一张模拟商户券。权益页可核对扣分和已领取权益。",
    actions: ["reward"],
    version: "1.0",
  },
  {
    id: "KB-041",
    group: 5,
    name: "会员、忠诚计划与积分",
    policy:
      "积分余额及兑换记录实时保存。每张券单独编号，余额不足时系统不受理兑换。",
    actions: ["reward", "subscription"],
    version: "1.0",
  },
  {
    id: "KB-042",
    group: 5,
    name: "服务调研与满意度反馈",
    policy:
      "反馈自愿填写，评分为 1 至 5 分，可追加简短建议，提交记录在服务中心保存。",
    actions: ["feedback"],
    version: "1.0",
  },
  {
    id: "KB-043",
    group: 6,
    name: "债务整合与还款排序",
    policy:
      "按各笔债务年利率由高到低分配给定还款预算，展示分配结果和剩余额。试算使用填写的金额。",
    actions: ["plan"],
    version: "1.0",
  },
  {
    id: "KB-044",
    group: 6,
    name: "预算、收支与应急储备",
    policy:
      "按月收入、必要开支和债务预算试算可结余金额及三个月必要开支对应的储备目标。",
    actions: ["plan"],
    version: "1.0",
  },
  {
    id: "KB-045",
    group: 6,
    name: "税务与资产传承",
    policy: "本教学台受理资料和流程咨询，记录具体问题并转交模拟顾问。",
    actions: ["appointment", "service"],
    version: "1.0",
  },
  {
    id: "KB-046",
    group: 6,
    name: "补助与困难支持政策",
    policy:
      "还款困难可先试算延期。其他补助需由专员核对资格，服务台记录已知情况和待核材料。",
    actions: ["extend", "service"],
    version: "1.0",
  },
  {
    id: "KB-047",
    group: 7,
    name: "登录、验证码与密码故障",
    policy:
      "说明失败时间和页面提示即可创建技术工单，模拟专员可在原单追问或答复。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-048",
    group: 7,
    name: "页面、提交与文件上传故障",
    policy:
      "提交异常可先查服务记录及交易流水，再附上原受理号和错误提示登记故障。",
    actions: ["service"],
    version: "1.0",
  },
  {
    id: "KB-049",
    group: 7,
    name: "数据同步与状态不一致",
    policy:
      "重新读取服务端记录可核对页面与账本。支付显示失败但已扣账时应引用原流水核查。",
    actions: ["dispute", "service"],
    version: "1.0",
  },
  {
    id: "KB-050",
    group: 7,
    name: "应用导航与操作入口",
    policy:
      "账户页查流水，信贷页查合同与账单，产品页查持仓，所有服务单可在服务中心回查。",
    actions: ["service"],
    version: "1.0",
  },
];

export const products = [
  {
    id: "P01",
    name: "青禾·日日盈",
    risk: "R1",
    rate: "2.10%",
    days: 0,
    min: 10000,
    desc: "灵活持有 · 随时赎回",
  },
  {
    id: "P02",
    name: "青禾·月享",
    risk: "R2",
    rate: "3.20%",
    days: 30,
    min: 100000,
    desc: "持有满 30 天可赎回",
  },
];

export const actions = {
  transfer: "账户互转",
  dispute: "申请交易争议核查",
  limit: "修改日转出限额",
  subscription: "设置会员续费",
  reminder: "设置还款提醒",
  contact: "维护紧急联系人",
  receipt: "生成交易回单",
  apply_loan: "申请周转贷",
  repay: "偿还下一期",
  extend: "试算与申请延期",
  settle: "提前结清试算",
  autopay: "设置自动还款",
  run_due: "运行到期检查",
  buy: "申购产品",
  redeem: "赎回持仓",
  freeze: "设置支出保护",
  service: "登记服务工单",
  appointment: "预约服务",
  reward: "兑换商户券",
  feedback: "提交服务评价",
  plan: "收支与债务试算",
  note: "追加工单说明",
  withdraw: "撤回申请",
  decide: "经办处理",
};
export type Action = keyof typeof actions;
