/* ==========================================================================
   View: Phiếu sửa chữa (Tất cả phiếu) — CODEX mục 11.4, 15.4
   API: GET /tickets (lọc + phân trang 25/50/100 phía máy chủ),
        GET /tickets/{c}, /tickets/{c}/history, /tickets/{c}/billing
   ========================================================================== */

export default function initialize() {

  const api = window.LML_API;
  const ui = window.LML_UI;
  const fmt = window.LML_FMT;
  const L = window.LML_LABELS;
  const { html } = window;
  const COLUMNS = 9;

  const state = { status: "all", category: "all", technician: "all", q: "", page: 0, size: 25, total: 0, totalPages: 1 };

  const el = {
    tbody: document.querySelector("[data-ticket-tbody]"),
    count: document.querySelector("[data-result-count]"),
    statusFilter: document.querySelector("[data-filter-status]"),
    categoryFilter: document.querySelector("[data-filter-category]"),
    techFilter: document.querySelector("[data-filter-tech]"),
    techField: document.querySelector("[data-tech-filter-field]"),
    search: document.querySelector("[data-table-search]"),
    rowsPerPage: document.querySelector("[data-rows-per-page]"),
    pageLabel: document.querySelector("[data-page-label]"),
    prevBtn: document.querySelector("[data-page-prev]"),
    nextBtn: document.querySelector("[data-page-next]"),
    drawer: document.querySelector("[data-ticket-detail-drawer]"),
    drawerSubtitle: document.querySelector("[data-ticket-detail-subtitle]"),
    drawerBody: document.querySelector("[data-ticket-detail-body]"),
  };

  let filterTimer;
  const dateFilters = createListFilters(el.tbody.closest('.table-scroll'), () => {
    state.page = 0; clearTimeout(filterTimer); filterTimer = setTimeout(load, 200);
  }, { search: false, sort: false });
  function query() {
    const dates = dateFilters.values();
    return {
      from: dates.from ? `${dates.from}T00:00:00+07:00` : null,
      to: dates.to ? `${dates.to}T23:59:59+07:00` : null,
      status: state.status === "all" ? null : state.status,
      category: state.category === "all" ? null : state.category,
      technician: state.technician === "all" ? null : state.technician,
      q: state.q.trim() || null,
      page: state.page,
      size: state.size,
    };
  }

  function isFiltered() {
    const dates = dateFilters.values();
    return !!dates.from || !!dates.to || state.status !== "all" || state.category !== "all" || state.technician !== "all" || state.q.trim() !== "";
  }

  // Không có TICKET_READ_ALL (kỹ thuật viên): GET /tickets chỉ trả phiếu được giao cho chính người đó.
  const ownOnly = () => !window.LML_AUTH.hasPermission("TICKET_READ_ALL");
  const CLOSED = ["COMPLETED", "DELIVERED", "AWAITING_RETURN", "RETURNED_UNREPAIRED"];

  let loadSequence = 0;
  async function load() {
    const sequence = ++loadSequence;
    ui.skeletonRows(el.tbody, COLUMNS, 6);
    el.count.textContent = "Đang tải…";
    try {
      const page = await api.tickets.list(query());
      if (sequence !== loadSequence) return;
      state.total = page.totalItems;
      state.totalPages = Math.max(1, page.totalPages);
      renderPagination();
      el.count.textContent = `${page.totalItems} phiếu`;
      if (page.items.length === 0) {
        ui.tableState(el.tbody, COLUMNS, isFiltered() ? "filtered" : "empty", {
          title: isFiltered() ? "Không tìm thấy phiếu phù hợp" : ownOnly() ? "Bạn chưa được phân công phiếu nào" : "Chưa có phiếu tiếp nhận nào",
        });
        return;
      }
      el.tbody.innerHTML = html`${page.items.map((t) => html`
        <tr>
          <td class="mono cell-primary">${t.code}</td>
          <td>${t.customer ? t.customer.fullName : "—"}</td>
          <td>${t.device.deviceTypeName}<br><span class="cell-muted">${t.device.productName}</span></td>
          <td>${L.CATEGORY[t.device.categoryCode] || "—"}</td>
          <td class="mono">${t.device.serialOrImei}</td>
          <td>${fmt.badgeOf(L.TICKET_STATUS, t.status)}</td>
          <td class="col-technician">${t.technicianName || html`<span class="cell-muted">Chưa có</span>`}</td>
          <td class="cell-muted">${fmt.dateTime(t.receivedAt)}</td>
          <td><button type="button" class="btn btn--secondary btn--sm" data-view-ticket="${t.code}">Xem chi tiết</button></td>
        </tr>`)}`;
      el.tbody.querySelectorAll("[data-view-ticket]").forEach((btn) => {
        btn.addEventListener("click", () => openDetail(btn.getAttribute("data-view-ticket")));
      });
    } catch (error) {
      if (sequence !== loadSequence) return;
      el.count.textContent = "Lỗi tải dữ liệu";
      ui.tableState(el.tbody, COLUMNS, "error", { title: "Không thể tải danh sách phiếu", desc: error.detail }, load);
    }
  }

  function renderPagination() {
    el.pageLabel.textContent = `Trang ${state.page + 1} / ${state.totalPages}`;
    el.prevBtn.disabled = state.page <= 0;
    el.nextBtn.disabled = state.page + 1 >= state.totalPages;
  }

  /* ---------------------------------------------------------------------- */
  /* Drawer chi tiết phiếu                                                   */
  /* ---------------------------------------------------------------------- */

  function section(title, body) {
    return html`<h3 class="card__title" style="margin:16px 0 10px;">${title}</h3>${body}`;
  }

  function kv(label, value, wide) {
    return html`<div class="detail-grid__item${wide ? " detail-grid__item--wide" : ""}"><span class="kv-key">${label}</span><span>${value}</span></div>`;
  }

  /** Báo giá đang gắn với phiếu và các phiếu xuất kho của chính kỹ thuật viên cho phiếu này. */
  async function technicianWork(t) {
    const [quotation, issues] = await Promise.all([
      t.activeQuotationCode ? api.quotations.get(t.activeQuotationCode).catch(() => null) : null,
      api.inventory.myIssues().then((list) => list.filter((issue) => issue.ticketCode === t.code)).catch(() => []),
    ]);
    return { quotation, issues };
  }

  function workSection(t, { quotation, issues }) {
    const i = t.inspection;
    const order = t.repairOrder;
    const result = order && order.results && order.results.length ? order.results[order.results.length - 1] : null;
    const qcLabel = (code) => (L.QC_STEPS.find((s) => s.code === code) || {}).label || code;
    return section(
      "Công việc kỹ thuật",
      html`
        <div class="detail-grid">
          ${i ? html`
            ${kv("Chẩn đoán", L.CLASSIFICATION[i.classification] || i.classification)}
            ${kv("Thời điểm chẩn đoán", fmt.dateTime(i.inspectedAt))}
            ${kv("Kết quả kiểm tra", i.findings, true)}
            ${i.outOfWarrantyReason ? kv("Lý do ngoài bảo hành", i.outOfWarrantyReason, true) : ""}
            ${i.proposedFix ? kv("Phương án sửa chữa", i.proposedFix, true) : ""}
            ${i.reclassNote ? kv("Lý do phân loại lại", i.reclassNote, true) : ""}` : kv("Chẩn đoán", "Chưa chẩn đoán", true)}
          ${quotation ? html`
            ${kv("Báo giá", html`<span class="mono">${quotation.code}</span> · ${fmt.money(quotation.grandTotal)}`)}
            ${kv("Duyệt / khách xác nhận", html`${fmt.badgeOf(L.QUOTE_APPROVAL, quotation.approval.status)} ${quotation.approval.status === "APPROVED" ? fmt.badgeOf(L.QUOTE_DECISION, quotation.customerDecision.status) : ""}`)}
            ${quotation.approval.note ? kv("Ghi chú của điều phối", quotation.approval.note, true) : ""}
            ${quotation.customerDecision.reason ? kv("Lý do khách từ chối", quotation.customerDecision.reason, true) : ""}` : ""}
          ${issues.length ? kv("Linh kiện xuất kho", html`${issues.map((issue) => html`
            <div><span class="mono">${issue.code}</span> ${fmt.badgeOf(L.STOCK_ISSUE_STATUS, issue.status)}
              <span class="cell-muted">${issue.lines.map((l) => `${l.sku} × ${l.quantity}`).join(", ")}</span>
              ${issue.rejectedReason ? html`<div class="cell-muted">Lý do từ chối: ${issue.rejectedReason}</div>` : ""}</div>`)}`, true) : ""}
          ${order ? kv("Bắt đầu sửa", order.startedAt ? fmt.dateTime(order.startedAt) : "Chưa bắt đầu") : ""}
          ${result ? html`
            ${kv("Kết quả Kiểm tra chất lượng", fmt.badgeOf(L.STEP_RESULT, result.qcResult))}
            ${kv("Công việc đã làm", result.workDone, true)}
            ${kv("Kiểm tra chất lượng từng bước", result.qcSteps.map((s) => `${qcLabel(s.step)}: ${(L.STEP_RESULT[s.result] || {}).label || s.result}`).join(" · "), true)}
            ${result.qcDetails ? kv("Ghi chú Kiểm tra chất lượng", result.qcDetails, true) : ""}` : ""}
        </div>`
    );
  }

  function billingSection(b) {
    return section(
      "Chi phí & thanh toán",
      html`
        <div class="billing-row"><span class="kv-key">Miễn phí trong bảo hành</span><span>${fmt.money(b.freeWarrantyAmount)}</span></div>
        <div class="billing-row"><span class="kv-key">Phí linh kiện ngoài bảo hành</span><span>${fmt.money(b.partsFee)}</span></div>
        <div class="billing-row"><span class="kv-key">Phí dịch vụ ngoài bảo hành</span><span>${fmt.money(b.serviceFee)}</span></div>
        <div class="billing-row"><span class="kv-key">Thuế VAT</span><span>${fmt.money(b.vat)}</span></div>
        <div class="billing-total-row"><span class="kv-key">Tổng khách phải trả</span><span>${fmt.money(b.total)}</span></div>
        <div style="margin-top:8px;">${fmt.badgeOf(L.PAYMENT_STATUS, b.paymentStatus)}</div>`
    );
  }

  function notesSection(t) {
    const rows = [...(t.customerNotes || []).map((n) => ({ ...n, kind: "Cho khách" })), ...(t.internalNotes || []).map((n) => ({ ...n, kind: "Nội bộ" }))]
      .sort((a, b) => new Date(b.at) - new Date(a.at));
    if (!rows.length) return "";
    return section(
      "Ghi chú",
      html`<div class="checklist">${rows.map((n) => html`
        <div class="checklist-item" style="flex-direction:column; align-items:flex-start; gap:4px;">
          <span class="cell-muted cell-muted--sm">${fmt.dateTime(n.at)} — ${n.kind} · ${L.ROLE[n.role] || n.role || ""}</span>
          <span class="checklist-item__label">${n.text}</span>
        </div>`)}</div>`
    );
  }

  function historySection(history) {
    const rows = history.statusHistory.slice().reverse();
    return section(
      "Lịch sử trạng thái",
      html`<div class="checklist">${rows.map((h) => html`
        <div class="checklist-item" style="flex-direction:column; align-items:flex-start; gap:4px;">
          <span class="cell-muted cell-muted--sm">${fmt.dateTime(h.at)} — ${h.actorName || h.actor} · ${L.ROLE[h.actorRole] || h.actorRole || ""}</span>
          <span class="checklist-item__label">${L.TICKET_STATUS[h.status].label}: ${h.description}</span>
        </div>`)}</div>`
    );
  }

  async function openDetail(code) {
    el.drawerSubtitle.textContent = code;
    ui.blockState(el.drawerBody, "loading");
    window.openDialog(el.drawer);
    try {
      const [t, history, billing] = await Promise.all([
        api.tickets.get(code),
        api.tickets.history(code),
        window.LML_AUTH.hasPermission("PAYMENT_READ") ? api.tickets.billing(code) : Promise.resolve(null),
      ]);
      const work = ownOnly() ? await technicianWork(t) : null;
      const customer = t.customer || {};
      const w = t.warrantyAtIntake || {};
      const c = t.cosmetic || {};
      el.drawerSubtitle.textContent = [customer.fullName, customer.phone].filter(Boolean).join(" · ") || t.code;
      const canWork = window.LML_AUTH.hasPermission("TICKET_REPAIR") && !CLOSED.includes(t.status);
      el.drawerBody.innerHTML = html`
        ${canWork ? html`<div class="action-bar action-bar--start"><a class="btn btn--primary btn--sm" href="/technician?ticket=${t.code}">Mở trong màn Kỹ thuật</a></div>` : ""}
        <div class="detail-grid">
          ${kv("Mã phiếu", html`<span class="mono">${t.code}</span>`)}
          ${kv("Trạng thái", fmt.badgeOf(L.TICKET_STATUS, t.status))}
          ${kv("Thiết bị", t.device.deviceTypeName)}
          ${kv("Hãng/Model", `${t.device.brandName} ${t.device.productName}`)}
          ${kv(t.device.identifierType === "IMEI" ? "IMEI" : "Serial", html`<span class="mono">${t.device.serialOrImei}</span>`)}
          ${kv("Nhóm thiết bị", L.CATEGORY[t.device.categoryCode] || "—")}
          ${kv("Kỹ thuật viên", t.technicianName || "Chưa phân công")}
          ${kv("Thời gian tiếp nhận", fmt.dateTime(t.receivedAt))}
          ${kv("Kênh tiếp nhận", L.CHANNEL[t.channel])}
          ${kv("Ngày hẹn trả", fmt.dateTime(t.promisedReturnAt))}
          ${kv("Triệu chứng khách hàng", t.reportedIssue, true)}
          ${t.assignment && t.assignment.note ? kv("Ghi chú phân công", t.assignment.note, true) : ""}
        </div>
        ${work ? workSection(t, work) : ""}
        ${t.warrantyRequestCode ? section("Ảnh / video khách gửi kèm", html`<div data-ticket-media></div>`) : ""}
        ${section("Thông tin bảo hành", html`
          <div class="detail-grid">
            ${kv("Tình trạng bảo hành", fmt.badgeOf(L.WARRANTY_STATUS, w.status))}
            ${kv("Nhà phân phối", w.distributor || "—")}
            ${kv("Ngày kích hoạt", fmt.date(w.activatedOn))}
            ${kv("Ngày hết hạn", fmt.date(w.expiresOn))}
            ${kv("Điều kiện bảo hành", w.conditions || "—", true)}
          </div>`)}
        ${section("Tình trạng ngoại quan khi tiếp nhận", html`
          <div class="detail-grid">
            ${kv("Vết trầy", L.SCRATCHES[c.scratches] || "—")}
            ${kv("Cấn móp", c.dents ? "Có" : "Không")}
            ${kv("Nứt/vỡ", c.cracks ? "Có" : "Không")}
            ${kv("Dấu hiệu ẩm nước", L.MOISTURE[c.moisture] || "—")}
            ${kv("Phụ kiện đi kèm", `${L.ACCESSORIES[c.accessories] || "—"}${c.accessoriesNote ? ` — ${c.accessoriesNote}` : ""}`)}
            ${kv("Tình trạng tem", t.sealCondition || "—")}
            ${c.notes ? kv("Ghi chú khác", c.notes, true) : ""}
          </div>`)}
        ${t.handover ? section("Bàn giao", html`
          <div class="detail-grid">
            ${kv("Người nhận", t.handover.receiverName)}
            ${kv("Thời điểm", fmt.dateTime(t.handover.handedOverAt))}
            ${kv("Tình trạng khi trả", t.handover.conditionOnReturn, true)}
            ${t.handover.newWarrantyNote ? kv("Ghi chú bảo hành mới", t.handover.newWarrantyNote, true) : ""}
          </div>`) : ""}
        ${notesSection(t)}
        ${billing ? billingSection(billing) : ""}
        ${historySection(history)}`;
      renderTicketMedia(el.drawerBody.querySelector("[data-ticket-media]"), t);
    } catch (error) {
      ui.blockState(el.drawerBody, "error", { desc: error.detail }, () => openDetail(code));
    }
  }

  function closeDetail() {
    window.closeDialog(el.drawer);
  }

  async function populateFilters() {
    ui.fillSelect(el.statusFilter, Object.entries(L.TICKET_STATUS).map(([value, s]) => ({ value, label: s.label })));
    ui.fillSelect(el.categoryFilter, Object.entries(L.CATEGORY).map(([value, label]) => ({ value, label })));
    if (!window.LML_AUTH.hasPermission("TICKET_ASSIGN")) {
      el.techField.hidden = true;
      return;
    }
    try {
      const technicians = await api.technicians.workload();
      ui.fillSelect(el.techFilter, technicians.map((t) => ({ value: t.technicianId, label: t.fullName })));
    } catch (error) {
      el.techField.hidden = true;
    }
  }

  window.LML_AUTH.ready(() => {
    if (ownOnly()) {
      el.tbody.closest("table").classList.add("is-own-only");
      document.title = "Soopi — Lịch sử phiếu được phân công";
      document.querySelector(".page-title").textContent = "Lịch sử phiếu được phân công";
      document.querySelector(".page-subtitle").textContent = "Mọi phiếu được phân công cho bạn, kể cả đã hoàn tất, đã bàn giao hoặc đã hủy";
    }
    const params = new URLSearchParams(location.search);
    if (params.get("q")) {
      state.q = params.get("q");
      el.search.value = state.q;
    }
    populateFilters();
    load();

    const onChange = (key, input) => () => {
      state[key] = input.value;
      state.page = 0;
      load();
    };
    el.statusFilter.addEventListener("change", onChange("status", el.statusFilter));
    el.categoryFilter.addEventListener("change", onChange("category", el.categoryFilter));
    el.techFilter.addEventListener("change", onChange("technician", el.techFilter));
    let timer = null;
    el.search.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(onChange("q", el.search), 300);
    });
    el.rowsPerPage.addEventListener("change", () => {
      state.size = Number(el.rowsPerPage.value);
      state.page = 0;
      load();
    });
    el.prevBtn.addEventListener("click", () => {
      state.page = Math.max(0, state.page - 1);
      load();
    });
    el.nextBtn.addEventListener("click", () => {
      state.page += 1;
      load();
    });

    document.querySelector("[data-ticket-detail-close]").addEventListener("click", closeDetail);
    el.drawer.addEventListener("click", (e) => {
      if (e.target === el.drawer) closeDetail();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !el.drawer.hasAttribute("hidden")) closeDetail();
    });
    if (params.get("ticket")) openDetail(params.get("ticket"));
  });
}
import { createListFilters } from './list-filters.js';
import { renderTicketMedia } from './media.js';
