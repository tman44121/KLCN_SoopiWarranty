/* ==========================================================================
   Trạng thái giao diện dùng chung — CODEX mục 15.2 (ui-errors), UI mục 13, 27
   - Bảng: skeleton đang tải / rỗng / rỗng theo bộ lọc / lỗi API + "Thử lại".
   - Lỗi API: fieldErrors hiện ngay cạnh trường, còn lại hiện toast.
   - Nút đang gửi: khóa + spinner cho tới khi request xong (thay simulateLoading).
   - Hộp xác nhận cho thao tác không hoàn tác được (mục 27).
   ========================================================================== */

export default function initialize() {

  const ICON_TABLE = window.html`<svg class="table-state__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 10h16"/></svg>`;
  const ICON_ERROR = window.html`<svg class="table-state__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>`;

  function skeletonRows(tbody, columns, rows = 5) {
    const cells = Array.from({ length: columns }, (_, i) =>
      window.html`<td><div class="skeleton-bar" style="width:${40 + ((i * 17) % 45)}%"></div></td>`
    );
    tbody.innerHTML = Array.from({ length: rows }, () => window.html`<tr class="table-skeleton-row">${cells}</tr>`)
      .join("");
  }

  /**
   * Ghi một hàng trạng thái vào tbody.
   * kind: "empty" | "filtered" | "error"; onRetry chỉ dùng cho "error".
   */
  function tableState(tbody, columns, kind, texts = {}, onRetry) {
    const isError = kind === "error";
    const title =
      texts.title ||
      (isError
        ? "Không thể tải dữ liệu"
        : kind === "filtered"
          ? "Không tìm thấy kết quả phù hợp"
          : "Chưa có dữ liệu");
    const desc =
      texts.desc ||
      (isError
        ? "Đã xảy ra lỗi khi kết nối máy chủ. Vui lòng thử lại."
        : kind === "filtered"
          ? "Hãy thử điều chỉnh bộ lọc hoặc từ khoá tìm kiếm."
          : "");
    tbody.innerHTML = window.html`
      <tr><td colspan="${columns}">
        <div class="table-state ${isError ? "table-state--error" : ""}">
          ${isError ? ICON_ERROR : ICON_TABLE}
          <div class="table-state__title">${title}</div>
          ${desc ? window.html`<div class="table-state__desc">${desc}</div>` : ""}
          ${isError && onRetry
            ? window.html`<div class="table-state__action"><button type="button" class="btn btn--secondary" data-retry-load>Thử lại</button></div>`
            : ""}
        </div>
      </td></tr>`;
    const retry = tbody.querySelector("[data-retry-load]");
    if (retry && onRetry) retry.addEventListener("click", onRetry);
  }

  /** Khối trạng thái cho vùng không phải bảng (danh sách, panel). */
  function blockState(container, kind, texts = {}, onRetry) {
    const isError = kind === "error";
    container.innerHTML = window.html`
      <div class="${isError ? "table-state table-state--error" : "empty-selection-hint"}">
        ${isError ? window.html`${ICON_ERROR}<div class="table-state__title">${texts.title || "Không thể tải dữ liệu"}</div>` : ""}
        <div class="${isError ? "table-state__desc" : ""}">${texts.desc || (kind === "loading" ? "Đang tải…" : "")}</div>
        ${isError && onRetry
          ? window.html`<div class="table-state__action"><button type="button" class="btn btn--secondary" data-retry-load>Thử lại</button></div>`
          : ""}
      </div>`;
    const retry = container.querySelector("[data-retry-load]");
    if (retry && onRetry) retry.addEventListener("click", onRetry);
  }

  let fieldErrorId = 0;
  function clearFieldErrors(form) {
    if (!form) return;
    form.querySelectorAll("[data-api-field-error]").forEach((note) => {
      const wrapper = note.parentElement;
      wrapper.querySelectorAll('[aria-describedby]').forEach((input) => {
        const ids = input.getAttribute('aria-describedby').split(/\s+/);
        if (!ids.includes(note.id)) return;
        const remaining = ids.filter(id => id !== note.id).join(' ');
        if (remaining) input.setAttribute('aria-describedby', remaining);
        else input.removeAttribute('aria-describedby');
        if (!input.validity?.customError) input.removeAttribute('aria-invalid');
      });
      wrapper.classList.remove('has-error');
      note.remove();
    });
  }

  /** One inline error pattern for staff forms and the public portal; preserve existing hints. */
  function fieldError(wrapper, message) {
    if (!wrapper) return false;
    let note = wrapper.querySelector(':scope > [data-api-field-error]');
    if (!note) {
      note = document.createElement('span');
      note.id = `soopi-field-error-${++fieldErrorId}`;
      note.className = 'form-field__error';
      note.setAttribute('data-api-field-error', '');
      note.setAttribute('role', 'alert');
      wrapper.appendChild(note);
    }
    note.textContent = message || 'Giá trị không hợp lệ.';
    wrapper.classList.add('has-error');
    wrapper.querySelectorAll('input:not([hidden]):not([type="hidden"]), select, textarea, [role="radiogroup"]').forEach(input => {
      const ids = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
      ids.add(note.id);
      input.setAttribute('aria-describedby', [...ids].join(' '));
      input.setAttribute('aria-invalid', 'true');
    });
    return true;
  }

  /** Hiện lỗi API: lỗi theo trường nằm cạnh trường tương ứng (name hoặc data-field), còn lại là toast. */
  function showError(error, form) {
    clearFieldErrors(form);
    let placed = 0;
    if (form && error && Array.isArray(error.fieldErrors)) {
      error.fieldErrors.forEach((errorField) => {
        const key = String(errorField.field || "");
        const leaf = key.split(".").pop();
        const input =
          form.querySelector(`[data-field="${CSS.escape(key)}"]`) ||
          form.querySelector(`[name="${CSS.escape(key)}"]`) ||
          form.querySelector(`[name="${CSS.escape(leaf)}"]`);
        const wrapper = input && input.closest(".form-field");
        if (!wrapper) return;
        if (fieldError(wrapper, errorField.message)) placed++;
      });
    }
    if (placed) form.querySelector('[aria-invalid="true"]')?.focus();
    if (placed === 0 || (error && error.code !== "VALIDATION_FAILED")) {
      window.showToast((error && error.detail) || "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.", "error");
    }
  }

  /** Chạy thao tác ghi: khóa nút + spinner đến khi xong; lỗi được hiển thị và ném tiếp cho nơi gọi. */
  async function busy(button, action) {
    if (button && button.disabled) return undefined;
    if (button) {
      button.disabled = true;
      button.classList.add("btn--loading");
    }
    try {
      return await action();
    } finally {
      if (button) {
        button.classList.remove("btn--loading");
        button.disabled = false;
      }
    }
  }

  /** Hộp xác nhận mục 27: không dùng OK/Cancel chung chung. Trả về Promise<boolean>. */
  function confirm({ title, message, confirmLabel, cancelLabel = "Hủy", destructive = true }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", title);
      overlay.innerHTML = window.html`
        <div class="modal modal--critical">
          <div class="modal__header"><div>
            <div class="modal__title">${title}</div>
            ${message ? window.html`<div class="modal__subtitle">${message}</div>` : ""}
          </div></div>
          <div class="modal__footer">
            <button type="button" class="btn btn--secondary" data-confirm-cancel>${cancelLabel}</button>
            <button type="button" class="btn ${destructive ? "btn--destructive" : "btn--primary"}" data-confirm-ok>${confirmLabel}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      window.openDialog(overlay);
      const done = (value) => {
        window.closeDialog(overlay);
        overlay.remove();
        resolve(value);
      };
      overlay.querySelector("[data-confirm-cancel]").addEventListener("click", () => done(false));
      overlay.querySelector("[data-confirm-ok]").addEventListener("click", () => done(true));
      overlay.addEventListener("keydown", (e) => {
        if (e.key === "Escape") done(false);
      });
    });
  }

  /**
   * Hộp nhập lý do bắt buộc (từ chối/hủy) — mục 27. Trả về Promise<string|null> (null = đã hủy).
   */
  function promptReason({ title, message, label = "Lý do", confirmLabel, placeholder = "" }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", title);
      overlay.innerHTML = window.html`
        <div class="modal modal--critical">
          <div class="modal__header"><div>
            <div class="modal__title">${title}</div>
            ${message ? window.html`<div class="modal__subtitle">${message}</div>` : ""}
          </div></div>
          <div class="modal__body">
            <div class="form-field" data-reason-field>
              <label for="lml-reason-input">${label}<span class="required-mark">*</span></label>
              <textarea id="lml-reason-input" data-reason-input placeholder="${placeholder}" aria-required="true"></textarea>
            </div>
          </div>
          <div class="modal__footer">
            <button type="button" class="btn btn--secondary" data-confirm-cancel>Hủy</button>
            <button type="button" class="btn btn--destructive" data-confirm-ok>${confirmLabel}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      window.openDialog(overlay);
      const input = overlay.querySelector("[data-reason-input]");
      input.focus();
      const done = (value) => {
        window.closeDialog(overlay);
        overlay.remove();
        resolve(value);
      };
      overlay.querySelector("[data-confirm-cancel]").addEventListener("click", () => done(null));
      overlay.querySelector("[data-confirm-ok]").addEventListener("click", () => {
        const value = input.value.trim();
        if (!value) {
          fieldError(overlay.querySelector("[data-reason-field]"), "Vui lòng nhập lý do.");
          input.focus();
          return;
        }
        done(value);
      });
      overlay.addEventListener("keydown", (e) => {
        if (e.key === "Escape") done(null);
      });
    });
  }

  /** Hiện mật khẩu tạm đúng một lần (backend không lưu bản rõ) kèm nút sao chép; đóng là mất. */
  function showTemporaryPassword({ title, message, password }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", title);
      overlay.innerHTML = window.html`
        <div class="modal">
          <div class="modal__header"><div>
            <div class="modal__title">${title}</div>
            ${message ? window.html`<div class="modal__subtitle">${message}</div>` : ""}
          </div></div>
          <div class="modal__body">
            <div class="temp-password" aria-label="Mật khẩu tạm"><span class="mono" data-temp-password>${password}</span></div>
            <p class="cell-muted" style="margin:10px 0 0">Mật khẩu này chỉ hiện một lần. Khách phải đổi mật khẩu mới ngay khi đăng nhập.</p>
          </div>
          <div class="modal__footer">
            <button type="button" class="btn btn--secondary" data-copy-password>Sao chép</button>
            <button type="button" class="btn btn--primary" data-confirm-ok>Đã báo cho khách</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      window.openDialog(overlay);
      const done = () => {
        window.closeDialog(overlay);
        overlay.remove();
        resolve();
      };
      const copy = overlay.querySelector("[data-copy-password]");
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(password);
          copy.textContent = "Đã sao chép";
        } catch {
          window.getSelection().selectAllChildren(overlay.querySelector("[data-temp-password]"));
        }
      });
      overlay.querySelector("[data-confirm-ok]").addEventListener("click", done);
      overlay.addEventListener("keydown", (e) => {
        if (e.key === "Escape") done();
      });
    });
  }

  /** In một khối nội dung: sao chép ra vùng .print-area cấp body (CSS in chỉ hiện vùng này). */
  function printElement(element) {
    const area = document.createElement("div");
    area.className = "print-area";
    area.appendChild(element.cloneNode(true));
    document.body.appendChild(area);
    window.print();
    area.remove();
  }

  /** Cuộn tới khối mới hiện: mượt khi được phép, nhảy thẳng khi người dùng chọn giảm chuyển động. */
  function scrollBehavior() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  }

  /** Option cho <select> từ danh sách [{value,label}] — giữ option đầu tiên (placeholder). */
  function fillSelect(select, options, keepFirst = true) {
    const first = keepFirst && select.options.length > 0 ? select.options[0].outerHTML : "";
    select.innerHTML =
      first + options.map((o) => window.html`<option value="${o.value}">${o.label}</option>`).join("");
  }

  /**
   * Ô gõ tìm thay cho <select> dài: gõ tới đâu danh sách lọc tới đó (không dấu, nhiều từ rời đều được).
   * Select ẩn vẫn giữ giá trị thật và nhận input/change như khi chọn trực tiếp. Gọi lại sau mỗi lần nạp option.
   */
  let searchSeq = 0;
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
  function searchSelect(select, placeholder = "Gõ SKU hoặc tên linh kiện…") {
    const box = select.previousElementSibling?.classList.contains("search-select")
      ? select.previousElementSibling
      : buildSearchSelect(select, placeholder);
    box.firstElementChild.value = select.value ? select.selectedOptions[0].text : "";
  }

  function buildSearchSelect(select, placeholder) {
    const id = `search-select-${++searchSeq}`;
    const box = document.createElement("div");
    box.className = "search-select";
    box.innerHTML = window.html`<input type="search" autocomplete="off" role="combobox" aria-autocomplete="list"
      aria-expanded="false" aria-controls="${id}" placeholder="${placeholder}"
      aria-label="${select.getAttribute("aria-label") || "Tìm linh kiện"}" /><ul id="${id}" class="search-select__list" role="listbox" popover="manual"></ul>`;
    const [input, list] = box.children;
    if (select.id) {
      input.id = `${select.id}-search`;
      document.querySelector(`label[for="${select.id}"]`)?.setAttribute("for", input.id);
    }
    select.before(box);
    select.hidden = true;

    let hits = [];
    let active = -1;
    const isOpen = () => list.matches(":popover-open");
    const matches = (query) => {
      const words = fold(query).split(/\s+/).filter(Boolean);
      return [...select.options].filter((o) => o.value && words.every((w) => fold(o.text).includes(w)));
    };
    // Danh sách nằm ở top layer (popover) nên không bị khung cuộn của bảng/drawer cắt; bám theo ô khi cuộn.
    // Ô hẹp (bảng báo giá trên điện thoại) vẫn có danh sách đủ rộng; sát đáy màn hình thì mở lên trên.
    const place = () => {
      const r = input.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, 280), innerWidth - 16);
      const below = r.bottom + 4 + list.offsetHeight <= innerHeight || r.top < list.offsetHeight + 4;
      Object.assign(list.style, {
        width: `${width}px`,
        left: `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`,
        top: `${below ? r.bottom + 4 : r.top - 4 - list.offsetHeight}px`,
      });
    };
    const mark = () => {
      [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
      if (active < 0) return input.removeAttribute("aria-activedescendant");
      input.setAttribute("aria-activedescendant", `${id}-${active}`);
      list.children[active].scrollIntoView({ block: "nearest" });
      return undefined;
    };
    const open = (query) => {
      hits = matches(query);
      active = query.trim() ? 0 : hits.findIndex((o) => o.value === select.value);
      list.innerHTML = hits.length
        ? hits.map((o, i) => window.html`<li id="${id}-${i}" role="option" data-i="${i}">${o.text}</li>`).join("")
        : window.html`<li class="search-select__empty">Không tìm thấy linh kiện phù hợp</li>`;
      if (!hits.length) active = -1;
      if (!isOpen()) {
        list.showPopover();
        window.addEventListener("scroll", place, true);
        window.addEventListener("resize", place);
      }
      place();
      mark();
      input.setAttribute("aria-expanded", "true");
    };
    const close = () => {
      if (isOpen()) list.hidePopover();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    };
    const commit = (option) => {
      close();
      const value = option ? option.value : "";
      input.value = option ? option.text : "";
      if (select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };

    input.addEventListener("focus", () => {
      input.select();
      open("");
    });
    input.addEventListener("input", () => open(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!isOpen()) return open(input.value);
        if (hits.length) active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
        mark();
      } else if (e.key === "Enter" && isOpen()) {
        e.preventDefault();
        if (active >= 0) commit(hits[active]);
      } else if (e.key === "Escape" && isOpen()) {
        e.stopPropagation(); // chỉ đóng danh sách, không đóng drawer
        close();
      }
      return undefined;
    });
    // Rời ô: xoá trắng = bỏ chọn; chữ gõ trùng đúng một linh kiện thì chọn nó; còn lại giữ linh kiện đang chọn.
    input.addEventListener("blur", () => {
      if (!input.value.trim()) return commit(null);
      const found = matches(input.value);
      return commit(found.length === 1 ? found[0] : select.selectedOptions[0]?.value ? select.selectedOptions[0] : null);
    });
    list.addEventListener("pointerdown", (e) => e.preventDefault()); // giữ focus ở ô gõ khi bấm vào danh sách
    list.addEventListener("click", (e) => {
      const li = e.target.closest("[data-i]");
      if (li) commit(hits[Number(li.dataset.i)]);
    });
    return box;
  }

  /** Bố cục danh sách + chi tiết xếp chồng dưới 1024px: chọn phiếu thì cuộn tới phần chi tiết. */
  function revealDetail(element) {
    if (!element || !window.matchMedia("(max-width: 1023px)").matches) return;
    element.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }

  window.LML_UI = {
    skeletonRows,
    tableState,
    blockState,
    showError,
    clearFieldErrors,
    fieldError,
    busy,
    confirm,
    promptReason,
    showTemporaryPassword,
    printElement,
    fillSelect,
    searchSelect,
    scrollBehavior,
    revealDetail,
  };
}
