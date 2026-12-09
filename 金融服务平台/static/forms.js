"use strict";
function inp(k, label, type = "text", val = "", attrs = "") {
  return (
    "<label>" +
    esc(label) +
    '<input required name="' +
    k +
    '" type="' +
    type +
    '" value="' +
    esc(val) +
    '" ' +
    attrs +
    "></label>"
  );
}
function txt(k, label, val = "", required = true) {
  return (
    "<label>" +
    esc(label) +
    '<textarea name="' +
    k +
    '" rows="3" maxlength="300" ' +
    (required ? "required" : "") +
    ">" +
    esc(val) +
    "</textarea></label>"
  );
}
function sel(k, label, options, val = "") {
  return (
    "<label>" +
    esc(label) +
    '<select name="' +
    k +
    '" required>' +
    options
      .map(
        ([v, t]) =>
          '<option value="' +
          esc(v) +
          '" ' +
          (String(v) === String(val) ? "selected" : "") +
          ">" +
          esc(t) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
function formFor(a, v) {
  const amounts = (k = "amount", lab = "金额（元）", d = "") =>
    inp(k, lab, "number", d, 'min="0.01" step="0.01"');
  const options = (ls) => ls.map((s) => [s, String(s)]);
  const reason = (lab = "情况说明") => txt("reason", lab);
  const productSel = () =>
    sel(
      "product",
      "选择产品",
      S.products.map((x) => [x.id, x.name + " · " + x.risk]),
      v,
    );
  const loans = () =>
    sel(
      "loan",
      "贷款合同",
      S.loans
        .filter((l) =>
          S.bills.some((b) => b.loan === l.id && b.status === "待还"),
        )
        .map((l) => [l.id, l.id + " · 青禾周转贷"]),
      v,
    );
  const direction = sel(
    "value",
    "新设置",
    [
      ["on", "开启"],
      ["off", "关闭"],
    ],
    S.settings[a] ? "off" : "on",
  );
  switch (a) {
    case "transfer":
      return (
        sel("source", "转出账户（转入另一个账户）", [
          ["main", "日常账户 · " + cash(S.accounts.main)],
          ["reserve", "储备账户 · " + cash(S.accounts.reserve)],
        ]) + amounts()
      );
    case "receipt":
    case "dispute": {
      const txs = S.tx.filter(
        (t) => a === "receipt" || (t.kind === "消费" && t.cents < 0),
      );
      return (
        sel(
          "tx",
          "原交易",
          txs.map((t) => [
            t.id,
            t.label + " · " + cash(t.cents) + " · " + t.id,
          ]),
          v,
        ) + (a === "dispute" ? reason("需核查的问题") : "")
      );
    }
    case "limit":
      return inp(
        "value",
        "日常账户每日转出限额（元）",
        "number",
        S.settings.limit / 100,
        'min="100" max="50000" step="0.01"',
      );
    case "autopay":
    case "freeze":
    case "subscription":
      return (
        '<p class="formhint">当前状态：' +
        (S.settings[a] ? "开启" : "关闭") +
        "</p>" +
        direction
      );
    case "contact":
      return inp(
        "value",
        "模拟联系人称呼与关系",
        "text",
        "",
        'maxlength="40" placeholder="例如：林青 · 家人"',
      );
    case "reminder":
      return sel(
        "value",
        "提醒时间",
        [
          [1, "提前 1 天"],
          [3, "提前 3 天"],
          [7, "提前 7 天"],
        ],
        S.settings.reminder,
      );
    case "apply_loan":
      return (
        amounts("amount", "申请金额（1,000 至 50,000 元）") +
        sel("months", "分期期数", options([3, 6, 12])) +
        reason("模拟借款用途")
      );
    case "extend":
      return loans() + inp("days", "顺延天数", "number", 7, 'min="1" max="30"');
    case "repay":
    case "settle":
      return (
        loans() +
        '<p class="formhint">下一步将显示本金、应扣金额或结清试算。确认后从日常账户扣款。</p>'
      );
    case "run_due":
      return "<p>检查到期提醒，并对已开启代扣的到期账单执行模拟扣款。下一步可预览本次影响。</p>";
    case "buy":
    case "redeem":
      return (
        productSel() +
        amounts("amount", a === "buy" ? "申购金额（元）" : "赎回金额（元）")
      );
    case "service":
      return (
        inp("subject", "服务事项", "text", v, 'maxlength="70"') +
        '<label>关联交易、合同或业务编号（选填）<input name="ref" maxlength="90"></label>' +
        reason()
      );
    case "appointment":
      return (
        inp("day", "预约日期", "date", S.tomorrow, 'min="' + S.tomorrow + '"') +
        sel("slot", "预约时段", options(["09:30", "14:00", "16:00"])) +
        reason("预约事项")
      );
    case "reward":
      return kv({
        权益: "青禾商户体验券",
        所需积分: "300",
        现有积分: S.settings.points,
      });
    case "feedback":
      return (
        sel("rating", "服务评分", options([5, 4, 3, 2, 1])) +
        txt("reason", "补充意见（选填）", "", false)
      );
    case "plan":
      return [
        ["income", "月收入（元）", 8000],
        ["expense", "每月必要开支（元）", 4500],
        ["budget", "本月还款预算（元）", 2000],
        ["debt1", "债务 1 本金（元）", 8000],
        ["rate1", "债务 1 年利率（%）", 8],
        ["debt2", "债务 2 本金（元）", 12000],
        ["rate2", "债务 2 年利率（%）", 4.8],
      ]
        .map(([k, l, d]) => inp(k, l, "number", d, 'min="0" step="0.01"'))
        .join("");
    case "note":
    case "withdraw":
    case "decide":
      return (
        inp("case", "受理编号", "text", v, "readonly") +
        (a === "note"
          ? reason("追加说明")
          : a === "decide"
            ? sel("decision", "处理决定", [
                ["yes", "同意 / 答复"],
                ["no", "驳回"],
              ]) + reason("经办意见")
            : "<p>确认后工单将标为已撤回。</p>")
      );
    default:
      throw Error("未找到办理入口");
  }
}
function openForm(a, v = "", saved = null) {
  modalContext = { a, v };
  const html =
    '<form id="opForm">' +
    formFor(a, v) +
    '<p class="error" id="err" role="alert"></p><div class="rowbtns"><button class="primary" type="submit">' +
    (a === "plan" ? "计算方案" : "预览办理内容") +
    "</button></div></form>";
  pop(S.actions[a], html);
  if (saved) {
    for (const [k, item] of Object.entries(saved)) {
      const e = $("#opForm").elements.namedItem(k);
      if (e) e.value = item;
    }
  }
  $("#opForm").onsubmit = async (ev) => {
    ev.preventDefault();
    if (requesting) return;
    const form = ev.currentTarget,
      data = Object.fromEntries(new FormData(form));
    requesting = true;
    form.querySelector("button").disabled = true;
    try {
      if (a === "plan") {
        const res = await api("plan", data);
        pop("试算结果", kv(res.details) + btn("调整输入", "backForm", "btn"));
        modalContext = { a, v, data };
        return;
      }
      const res = await api("preview", { action: a, params: data });
      modalContext = { a, v, data, token: res.token };
      pop(
        "请核对 · " + S.actions[a],
        kv(res.details) +
          '<p class="formhint">确认后将保存此次办理，预览有效期为 5 分钟。</p><p id="err" class="error" role="alert"></p><div class="rowbtns">' +
          btn("确认办理", "confirm", "primary") +
          btn("返回修改", "backForm") +
          "</div>",
      );
    } catch (e) {
      $("#err").textContent = e.message;
    } finally {
      requesting = false;
      if (form.isConnected) form.querySelector("button").disabled = false;
    }
  };
}
function caseDetail(id) {
  const c = S.cases.find((x) => x.id === id);
  if (!c) return;
  const translated = {
    days: "延期天数",
    n: "目标期次",
    due: "原到期日",
    new: "拟调整至",
    months: "期数",
    purpose: "借款用途",
    reason: "原因",
    cents: "金额",
  };
  const data = {};
  for (const [k, v] of Object.entries(c.payload))
    data[translated[k] || k] = k === "cents" ? cash(v) : v;
  pop(
    c.title,
    tag(c.status, c.status === "待处理") +
      kv({ 受理编号: id, 关联对象: c.ref || "—", ...data }) +
      '<h3>处理记录</h3><div class="timeline">' +
      S.events
        .filter((e) => e.case_id === id)
        .map(
          (e) =>
            "<p><small>" +
            esc(e.at.replace("T", " ")) +
            " · " +
            esc(e.actor) +
            '</small><br><span class="casebody">' +
            esc(e.body) +
            "</span></p>",
        )
        .join("") +
      "</div>" +
      (c.status === "待处理"
        ? '<div class="rowbtns">' +
          op("note", id) +
          (S.role === "staff"
            ? op("decide", id, "primary")
            : op("withdraw", id)) +
          "</div>"
        : ""),
  );
}
function txDetail(id) {
  const t = S.tx.find((x) => x.id === id);
  if (!t) return;
  const related = S.cases.filter((c) => c.ref === t.id),
    refunds = S.tx.filter((x) => x.kind === "退款" && x.ref === t.id);
  pop(
    "交易详情",
    kv({
      交易事项: t.label,
      原流水: t.id,
      账户: labels[t.acct],
      入账金额: cash(t.cents),
      入账时间: t.at.replace("T", " "),
      "商户 / 对方": t.merchant,
      账务状态: "已入账",
      交易反馈: t.payment,
      关联编号: t.ref || "—",
    }) +
      (t.payment === "失败"
        ? '<p class="notice">本笔已扣账，商户反馈失败。' +
          esc(disputeState(t.id)) +
          "。</p>"
        : "") +
      related
        .map((c) =>
          stack(c.title, c.status, btn(c.id, "case", "linkbtn", c.id)),
        )
        .join("") +
      refunds
        .map((r) =>
          stack("退款已入账", r.id, btn(cash(r.cents), "tx", "linkbtn", r.id)),
        )
        .join("") +
      '<div class="rowbtns">' +
      op("receipt", t.id) +
      (t.kind === "消费" && disputeState(t.id) === "可提交争议核查"
        ? op("dispute", t.id)
        : "") +
      "</div>",
  );
}
function receiptDetail(id) {
  const r = S.receipts.find((x) => x.id === id);
  if (!r) return;
  const t = S.tx.find((x) => x.id === r.tx);
  pop(
    "青禾金融 · 教学交易回单",
    kv({
      回单编号: r.id,
      流水号: r.tx,
      账户: labels[t.acct],
      交易摘要: t.label,
      交易对象: t.merchant,
      入账金额: cash(t.cents),
      入账时间: t.at,
      回单生成: r.at,
    }) + btn("打印回单", "print", "primary"),
  );
}
async function handle(a, v, button) {
  if (a === "go") {
    if ($("#modal").open) $("#modal").close();
    route(v);
    return;
  }
  if (a === "case") return caseDetail(v);
  if (a === "tx") return txDetail(v);
  if (a === "showReceipt") return receiptDetail(v);
  if (a === "print") {
    window.print();
    return;
  }
  if (a === "role") {
    await api("role", { role: S.role === "staff" ? "customer" : "staff" });
    await refresh();
    return;
  }
  if (a === "backForm")
    return openForm(modalContext.a, modalContext.v, modalContext.data);
  if (a === "confirm") {
    if (requesting) return;
    requesting = true;
    button.disabled = true;
    try {
      const context = modalContext;
      const res = await api("confirm", {
        token: context.token,
        confirmed: true,
      });
      await refresh();
      const follow = S.cases.some((c) => c.id === res.ref)
        ? btn("查看工单", "case", "primary", res.ref)
        : context.a === "receipt"
          ? btn("打开回单", "showReceipt", "primary", res.ref)
          : "";
      pop(
        "办理结果",
        tag(res.status) +
          kv({ ...res.details, 业务编号: res.ref }) +
          '<div class="rowbtns">' +
          follow +
          btn("完成", "close", "btn") +
          "</div>",
      );
    } catch (e) {
      if ($("#err")) $("#err").textContent = e.message;
      else toast(e.message);
      button.disabled = false;
    } finally {
      requesting = false;
    }
    return;
  }
  if (a === "close") {
    $("#modal").close();
    return;
  }
  if (S.actions[a]) openForm(a, v);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-do]");
  if (!b) return;
  handle(b.dataset.do, b.dataset.val || "", b).catch((err) =>
    toast(err.message),
  );
});
document.addEventListener("input", (e) => {
  if (e.target.matches("#kbFilter,#kbGroup")) kbResults();
  if (e.target.matches("#txFilter,#txDir")) {
    const q = $("#txFilter").value.trim().toLowerCase(),
      d = $("#txDir").value;
    $("#txTable").innerHTML = ledger(
      S.tx.filter(
        (t) =>
          [t.id, t.merchant, t.label, t.kind, t.ref]
            .join(" ")
            .toLowerCase()
            .includes(q) &&
          (!d || (d === "in" ? t.cents > 0 : t.cents < 0)),
      ),
    );
  }
});
$("#menu").onclick = () => $("#side").classList.toggle("open");
$("#close").onclick = () => $("#modal").close();
$("#searchBtn").onclick = () => {
  route("knowledge");
  setTimeout(() => $("#kbFilter")?.focus(), 50);
};
$("#noticeBtn").onclick = () =>
  pop(
    "站内信",
    S.notices
      .map((n) =>
        stack(
          n.title,
          n.detail + " · " + n.at.replace("T", " "),
          S.cases.some((c) => c.id === n.ref)
            ? btn("工单", "case", "linkbtn", n.ref)
            : S.tx.some((t) => t.id === n.ref)
              ? btn("流水", "tx", "linkbtn", n.ref)
              : "",
        ),
      )
      .join("") || empty("暂无消息"),
  );
window.addEventListener("hashchange", routeState);
window.addEventListener("resize", chart);
routeState();
refresh().catch((e) => {
  $("#main").textContent = "读取失败，请刷新重试。" + e.message;
});
