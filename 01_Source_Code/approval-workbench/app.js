import { roles, stages, testUsers, currentVersion, canStart, canViewRecord, fullQuantities, availableActions, orderPauseActions, canFillCustomerCode, isVersionUpload, revisionInstruction, updateWorkflow } from './workflow.js';
import { openApprovalDatabase, readActiveRecords, readLegacyRecords, readApprovalStore, saveApprovalRecords } from './database.js';
import { attachmentField, bindAttachmentFields } from './attachment-input.js';
import { mountPdfPreview } from './pdf-preview.js';
import { addPurchaseTestCases } from './test-cases.js';
import { bindSalesOrderOcr, salesOrderImageField } from './sales-order-ocr.js';
import { clearUploadThumbnails } from './upload-thumbnails.js';

function workbench() {
  const root = document.getElementById('design-file-approval-workbench');
  const pick = selector => root.querySelector(selector);
  const search = pick('#aw-search');
  const detail = pick('#aw-detail');
  const form = pick('#aw-form');
  const pauseButton = pick('#aw-pause');
  const viewer = pick('#aw-viewer');
  const previewFrame = pick('.aw-preview-frame');
  const previewContent = pick('#aw-preview-content');
  const previewDownload = pick('#aw-preview-download');
  const previewFullscreen = pick('#aw-preview-fullscreen');
  const rolePicker = pick('#aw-role');
  const imagePreviewTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
  const purchaseUnits = ['个', '张', '套'];
  const oldRoles = { lead: '设计主管', delivery: '交付专员' };
  const oldStatus = { lead: '待设计复核', sales: '待业务确认', returned: '退回修改', released: '已封版' };
  const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const state = {
    user: testUsers[0], view: 'all', selected: null, draft: null, busy: false, records: [], legacy: [],
    get role() { return this.user.role; }
  };
  let db;
  let channel;
  let previewRequest = 0;
  let disposePreview;
  const actions = {
    start: { text: '发起审批', submit: '提交法规审核', message: '客户确认稿已提交法规审核。' },
    approve: { text: '确认通过', message: '法规已通过，转业务最终确认。' },
    return: { text: '退回修改', note: '修改内容', evidence: true, message: '修改要求已退回对应业务员。' },
    assign: { text: '安排设计修改', message: '已转给设计师改稿。' },
    keep: { text: '不修改，业务确认通过', message: '已记录业务确认沿用原稿，转设计制稿。' },
    wait: { text: '等待客户确认', note: '待确认事项', message: '已登记待客户确认事项。' },
    resume: { text: '恢复处理', message: '已恢复业务处理。' },
    resubmit: { text: '提交修改复核', message: '新版已提交法规复审。' },
    confirm: { text: '确认稿件', message: '已转给设计师制作和封版。' },
    requestRevision: { text: '安排设计修改', note: '业务修改要求', message: '已转给设计师改稿。' },
    returnToSales: { text: '退回业务确认', note: '需要业务确认的事项', message: '已转回业务员确认。' },
    quantities: { text: '登记采购数量', message: '采购数量已保存。' },
    withdraw: { text: '撤销审批', submit: '确认撤销', message: '审批已撤销。' },
    release: { text: '自检并封版', message: '生产文件已封版。' },
    pauseOrder: { text: '暂停该订单', message: '订单已暂停。' },
    unpauseOrder: { text: '取消暂停', message: '已取消订单暂停。' },
    fillCustomerCode: { text: '补填客户编号', submit: '保存客户编号', message: '客户编号已保存。' }
  };
  const copyFields = { title: '客户名', order: '销售单号', customerCode: '客户编号' };

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  rolePicker.innerHTML = testUsers.map(({ id, role, name }) =>
    `<option value="${id}">${escape(name ? `${name}（${roles[role]}）` : roles[role])}</option>`).join('');
  const versionText = number => 'V' + number;
  const reference = record => 'AP-' + String(record.id).padStart(3, '0');
  const keyFor = record => (record.legacy ? 'legacy-' : 'active-') + record.id;
  const selectedRecord = () => [...state.records, ...state.legacy].find(record =>
    keyFor(record) === state.selected && canViewRecord(record, state.user));
  const say = message => { pick('#aw-feedback').textContent = message; };
  const showTime = time => timeFormat.format(new Date(time));
  const quantityText = item => item.quantity && item.unit ? item.quantity + ' ' + item.unit : '待采购填写';

  function copyButton(field) {
    return `<button class="aw-copy" type="button" data-copy="${field}" aria-label="复制${copyFields[field]}">复制</button>`;
  }

  async function copyOrderField(field) {
    const value = selectedRecord()?.[field];
    if (!value || !Object.hasOwn(copyFields, field)) return;
    try {
      await navigator.clipboard.writeText(value);
      say(`已复制${copyFields[field]}。`);
    } catch {
      say(`无法复制${copyFields[field]}，请选中文字后手动复制。`);
    }
  }

  function statusText(record) {
    if (record.legacy) return oldStatus[record.status] ?? '旧流程记录';
    if (record.status === 'review' && record.reviewKind === 'revised') return '待法规复审';
    return stages[record.status].label;
  }

  function badge(record) {
    const status = statusText(record);
    return record.paused
      ? `<span class="aw-badge paused">${status} · 已暂停</span>`
      : `<span class="aw-badge ${record.status}">${status}</span>`;
  }

  function isPdf(file) {
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  }

  function attachmentList(files) {
    if (!files.length) return '';
    return `<ul class="aw-attachments">${files.map(file => {
      const key = escape(file.key);
      const name = escape(file.name);
      const preview = isPdf(file) || imagePreviewTypes.has(file.type)
        ? `<button type="button" data-file="${key}" data-mode="preview" aria-label="预览 ${name}">预览</button>` : '';
      return `<li><span class="aw-attach-name">${name}</span><span class="aw-file-actions">${preview}<button type="button" data-file="${key}" data-mode="download" aria-label="下载 ${name}">下载</button></span></li>`;
    }).join('')}</ul>`;
  }

  function attachments(record) {
    return [...record.versions.flatMap(version => version.files), ...(record.quantityFiles ?? []),
      ...record.history.flatMap(item => item.files ?? [])];
  }

  async function openAttachment(key, mode) {
    const record = selectedRecord();
    const file = record && attachments(record).find(item => item.key === key);
    if (!file) return;
    const request = mode === 'preview' ? ++previewRequest : null;
    try {
      const source = file.url ? null : await readApprovalStore(db, 'attachments', key);
      if (!file.url && !source) throw Error('附件无法读取。');
      if (record !== selectedRecord() || (request !== null && request !== previewRequest)) return;
      const url = file.url || URL.createObjectURL(source);
      if (mode === 'download') {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = file.name;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        if (source) setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return;
      }
      disposePreview?.();
      pick('#aw-preview-title').textContent = file.name;
      previewDownload.href = url;
      previewDownload.download = file.name;
      if (!viewer.open) viewer.showModal();
      if (isPdf(file)) {
        const closePdf = mountPdfPreview(previewContent, source ?? url, file.name);
        disposePreview = () => { closePdf(); if (source) URL.revokeObjectURL(url); };
      } else {
        const image = document.createElement('img');
        image.src = url;
        image.alt = file.name;
        previewContent.replaceChildren(image);
        disposePreview = () => { image.remove(); if (source) URL.revokeObjectURL(url); };
      }
    } catch (error) {
      if (request === null || request === previewRequest) say(error.message || '无法打开附件。');
    }
  }

  function quantities(items) {
    return `<ul class="aw-quantity-list">${items.map(item => `<li><span>${escape(item.material)}${item.sku ? ' · ' + escape(item.sku) : ''}</span><strong>${escape(quantityText(item))}</strong></li>`).join('')}</ul>`;
  }

  function actorText(event) {
    const job = roles[event.role] ?? oldRoles[event.role];
    return event.actorName ? `${event.actorName}（${job}）` : job;
  }

  function uploaderText(version, event) {
    if (event?.actorId) return actorText(event);
    const role = version.uploader?.role ?? event?.role;
    const job = roles[role] ?? oldRoles[role];
    if (version.uploader?.name) return job ? `${version.uploader.name}（${job}）` : version.uploader.name;
    return job ? `${job}（姓名未记录）` : '未记录';
  }

  function history(record) {
    return `<details${record.legacy ? ' open' : ''}>
      <summary>流转记录 <span>${record.history.length}</span></summary>
      <ol class="aw-history">${[...record.history].reverse().map(item => {
        const uploaded = isVersionUpload(item, record.legacy) && record.versions.find(version => version.number === item.number);
        const actor = uploaded ? uploaderText(uploaded, item) : actorText(item);
        return `<li><strong>${escape(item.label)}</strong><time>${showTime(item.at)}</time>
          <span>${escape(actor)} · ${versionText(item.number)}</span>
          ${item.note ? `<p class="aw-note">${escape(item.note)}</p>` : ''}
          ${uploaded ? `<span>${item.number === 1 ? '本次上传的文件' : '本次上传的新文件'}</span>${attachmentList(uploaded.files)}`
            : attachmentList(item.files ?? [])}</li>`;
      }).join('')}</ol></details>`;
  }

  function versions(record) {
    return `<details><summary>版本记录 <span>${record.versions.length}</span></summary>
      <ul class="aw-versions">${[...record.versions].reverse().map(item => {
        const event = record.history.find(entry => entry.number === item.number && isVersionUpload(entry, record.legacy));
        return `<li><strong>${versionText(item.number)}</strong> · ${showTime(item.at)}
          <span>上传人：${escape(uploaderText(item, event))}</span>
          ${item.note ? `<p class="aw-note">${escape(item.note)}</p>` : ''}${attachmentList(item.files)}</li>`;
      }).join('')}</ul></details>`;
  }

  function stepLine(record) {
    const stage = stages[record.status].step;
    return `<ol class="aw-steps" aria-label="审批流程">
      ${['上传客户确认稿', '法规审核', '业务确认', '设计制稿与自检', '封版归档'].map((label, index) => `
        <li class="${index < stage ? 'done' : index === stage ? 'current' : ''}"${index === stage ? ' aria-current="step"' : ''}>
        <span aria-hidden="true">${index < stage ? '✓' : '○'}</span> ${label}</li>`).join('')}
      </ol>`;
  }

  function renderDetail(record) {
    if (!record) {
      detail.innerHTML = '<p class="aw-empty">选择审批单查看流转详情。</p>';
      return;
    }
    const last = currentVersion(record);
    const heading = `<div class="aw-detail-top"><span>${reference(record)} · ${versionText(last.number)}</span>${badge(record)}</div>
      <div class="aw-detail-heading"><h3>${escape(record.title)}</h3>${record.legacy ? '' : copyButton('title')}</div>`;
    if (record.legacy) {
      detail.innerHTML = `${heading}<p class="aw-muted">${escape(record.project)} · 旧流程记录</p>
        <section class="aw-files"><h4>留存附件</h4>${attachmentList(last.files)}</section>${history(record)}${versions(record)}`;
      return;
    }
    const owner = stages[record.status].owner;
    const withdrawn = record.status === 'withdrawn';
    const ownerText = withdrawn ? roles.purchase : owner === 'sales' ? record.salesperson : roles[owner];
    const ownerLabel = withdrawn ? '撤销岗位' : record.paused ? '恢复后处理人' : '当前处理人';
    const waiting = record.status === 'waiting' ? record.history.findLast(item => item.label === '业务等待客户确认')?.note : '';
    const pauseNote = record.status === 'released' ? '订单已暂停。请采购跟单暂缓下单或安排生产。'
      : '订单已暂停。业务员取消暂停后，从当前节点继续审批。';
    const decision = record.decision;
    const buttons = availableActions(record, state.role).map((action, index) =>
      `<button type="button" ${action === 'withdraw' ? 'class="aw-withdraw"' : index === 0 ? 'class="aw-primary"' : ''} data-action="${action}">${actions[action].text}</button>`).join('');
    detail.innerHTML = `${heading}
      <dl class="aw-order"><div><dt>销售单号</dt><dd class="aw-copy-value"><span>${escape(record.order)}</span>${copyButton('order')}</dd></div>
        <div><dt>客户国家</dt><dd>${escape(record.country)}</dd></div>
        <div><dt>负责业务员</dt><dd>${escape(record.salesperson)}</dd></div>
        <div><dt>客户编号</dt><dd class="aw-copy-value">${record.customerCode
          ? `<span>${escape(record.customerCode)}</span>${copyButton('customerCode')}`
          : `<span class="aw-muted">未填写</span>${canFillCustomerCode(record, state.role)
            ? '<button class="aw-copy" type="button" data-action="fillCustomerCode" aria-label="补填客户编号">补填</button>' : ''}`}</dd></div>
        ${record.status === 'released' ? '' : `<div><dt>${ownerLabel}</dt><dd>${escape(ownerText)}</dd></div>`}
      </dl>
      ${withdrawn ? '' : stepLine(record)}
      ${record.paused ? `<p class="aw-pause-note">${pauseNote}</p>` : ''}
      ${record.reviewKind === 'revised' ? '<p class="aw-flag">修改复核</p>' : ''}
      ${record.businessProceedVersion === last.number ? '<p class="aw-flag">业务已确认沿用原稿</p>' : ''}
      ${decision ? `<section class="aw-review-note ${decision.kind === 'required' ? 'aw-return' : ''}">
        <h4>${decision.kind === 'required' ? '法规修改要求' : '法规优化建议'} · ${versionText(decision.number)}</h4>
        <p class="aw-note">${escape(decision.note)}</p>${attachmentList(decision.files)}</section>` : ''}
      ${waiting ? `<p class="aw-muted aw-note">待确认事项 · ${escape(waiting)}</p>` : ''}
      ${record.status !== 'released' ? `<section class="aw-files"><h4>${record.confirmed ? '制稿时确认数量' : '采购数量'}</h4>
        ${quantities(record.confirmed?.items ?? record.items)}
        ${record.quantityFiles.length ? `<details><summary>采购明细附件</summary>${attachmentList(record.quantityFiles)}</details>` : ''}
      </section>` : ''}
      <section class="aw-files"><h4>客户确认稿 · ${versionText(last.number)}</h4>${attachmentList(last.files)}</section>
      ${buttons ? `<div class="aw-actions">${buttons}</div>` : ''}
      ${history(record)}${versions(record)}`;
  }

  function needsRole(record) {
    if (state.role === 'purchase') return availableActions(record, state.role).includes('quantities') && !fullQuantities(record.items);
    return availableActions(record, state.role).length > 0;
  }

  function render() {
    const visible = state.records.filter(record => canViewRecord(record, state.user));
    const todo = visible.filter(needsRole);
    const archive = visible.filter(record => record.status === 'released');
    const legacy = state.legacy.filter(record => canViewRecord(record, state.user));
    const tabData = [
      ['all', state.role === 'sales' ? '我的审批' : '全部审批', visible], ['mine', '待我处理', todo], ['released', '封版归档', archive]
    ];
    if (legacy.length) tabData.push(['legacy', '旧流程记录', legacy]);
    pick('#aw-filters').innerHTML = tabData.map(([key, label, records]) =>
      `<button type="button" data-view="${key}" aria-pressed="${state.view === key}">${label} <span>${records.length}</span></button>`).join('');
    pick('#aw-start').hidden = !canStart(state.role);
    const query = search.value.trim().toLocaleLowerCase();
    const scope = tabData.find(tab => tab[0] === state.view)?.[2] ?? visible;
    const rows = scope.filter(record => !query || [
      record.title, record.order ?? record.project, record.salesperson ?? '', record.country ?? '', reference(record),
      ...currentVersion(record).files.map(file => file.name)
    ].some(term => term.toLocaleLowerCase().includes(query)));
    if (!rows.some(record => keyFor(record) === state.selected)) state.selected = rows[0] ? keyFor(rows[0]) : null;
    pick('#aw-list').innerHTML = rows.map(record => `
      <button class="aw-row" type="button" data-id="${keyFor(record)}" aria-pressed="${keyFor(record) === state.selected}">
        <span class="aw-file"><strong>${escape(record.title)}</strong><small>${escape(record.legacy ? record.project : record.order + ' · 业务员 ' + record.salesperson)}</small></span>
        <span class="aw-meta">${record.reviewKind === 'revised' && record.status === 'review' ? '<span class="aw-flag">修改复核</span>' : ''}
        <span>${versionText(currentVersion(record).number)}</span>${badge(record)}</span>
      </button>`).join('') || '<p class="aw-empty">当前视图暂无符合条件的审批单。</p>';
    const selected = selectedRecord();
    const [pauseAction] = orderPauseActions(selected, state.role);
    pauseButton.hidden = !pauseAction;
    pauseButton.dataset.action = pauseAction ?? '';
    if (pauseAction) pauseButton.textContent = actions[pauseAction].text;
    renderDetail(selected);
  }

  function materialRow(item, editable, mustQuantity, remove) {
    const units = item.unit && !purchaseUnits.includes(item.unit) ? [...purchaseUnits, item.unit] : purchaseUnits;
    return `<div class="aw-input-row">
      <label>采购物料<input name="material" value="${escape(item.material)}" ${editable ? 'required' : 'readonly'} maxlength="80"></label>
      <label>SKU（选填）<input name="sku" value="${escape(item.sku)}" maxlength="80" placeholder="SKU 编码或色号"></label>
      <label>采购数量<input name="quantity" type="number" step="any" min="0.000001" value="${escape(item.quantity)}" ${mustQuantity ? 'required' : ''}></label>
      <label>单位<select name="unit" ${mustQuantity ? 'required' : ''}>
        <option value="">请选择</option>
        ${units.map(unit => `<option value="${escape(unit)}"${unit === item.unit ? ' selected' : ''}>${escape(unit)}</option>`).join('')}
      </select></label>
      ${remove ? '<button type="button" data-remove-row aria-label="删除本行物料">删除</button>' : ''}
      </div>`;
  }

  function actionContext(action) {
    const record = selectedRecord();
    return { action, id: record?.id, revision: record?.history.length, actorId: state.user.id };
  }

  function openForm(action) {
    const record = selectedRecord();
    const info = actions[action];
    state.draft = actionContext(action);
    pauseButton.disabled = true;
    const mustQuantities = action === 'quantities' || state.role === 'purchase';
    const materials = record?.items ?? [];
    let fields = '';
    let hint = '';
    if (action === 'withdraw') hint = '确认后，这张审批单停止流转，原稿、附件和审批记录仍可查看。';
    if (action === 'start') {
      const salespersonField = state.role === 'sales'
        ? `<label>负责业务员姓名<input value="${escape(state.user.name)}" readonly></label>`
        : '<label>负责业务员姓名<input name="salesperson" maxlength="80" required></label>';
      fields = `${salesOrderImageField}<div class="aw-fields">
        <label>客户名<input name="title" maxlength="100" required></label>
        <label>客户国家<input name="country" maxlength="80" required></label>
        <label>系统销售单号<input name="order" maxlength="80" required></label>
        ${salespersonField}
        <label>客户编号（选填）<input name="customerCode" maxlength="80"></label>
      </div>${attachmentField('attachments', '客户确认稿', true)}`;
      hint = state.role === 'sales' ? '采购跟单可在业务最终确认前补齐数量。' : '按销售单上的实际业务员和各物料采购数量填写。';
    }
    if (action === 'fillCustomerCode') fields = '<label>客户编号<input name="customerCode" maxlength="80" required></label>';
    if (action === 'start' || action === 'quantities') {
      const rows = action === 'start' ? [{ material: '', quantity: '', unit: '' }] : materials;
      fields += `<fieldset><legend>采购数量及单位</legend><div id="aw-form-materials">
        ${rows.map(item => materialRow(item, action === 'start', mustQuantities, false)).join('')}</div>
        <button type="button" data-add-material>添加 SKU 项</button>
      </fieldset>${attachmentField('quantityFiles', '采购明细附件（选填）')}`;
    }
    if (info.evidence) {
      fields += attachmentField('attachments', '法规标注截图或文件（选填）');
    }
    if (action === 'resubmit') {
      hint = '新版继续沿用同一审批单，提交后带「修改复核」标识。';
      const instruction = revisionInstruction(record);
      if (instruction.text) fields += `<div class="aw-review-note"><h4>${instruction.source}</h4><p class="aw-note">${escape(instruction.text)}</p></div>`;
      fields += attachmentField('attachments', '修改后的确认稿', true);
    }
    if (action === 'keep') {
      const ready = fullQuantities(materials);
      const identification = `${versionText(currentVersion(record).number)} · ${record.salesperson}`;
      hint = '业务确认沿用原稿 ' + identification + '，确认后交设计制稿。';
      fields += quantities(materials) + (ready
        ? '<label class="aw-check"><input type="checkbox" name="checked" required> 已与客户确认沿用原稿，并核对采购数量及单位。</label>'
        : '<p class="aw-error">请由采购跟单补齐采购数量及单位。</p>');
    }
    const disabled = action === 'keep' && !fullQuantities(materials);
    const noteLabel = action === 'keep' ? '客户沟通说明（选填）'
      : action === 'withdraw' ? '撤销原因（选填）' : info.note ?? '说明（选填）';
    const note = action === 'resubmit' || action === 'fillCustomerCode' ? ''
      : `<label>${noteLabel}<textarea name="note" rows="2" maxlength="2500"${info.note ? ' required' : ''}></textarea></label>`;
    clearUploadThumbnails(form);
    form.innerHTML = `<h3>${info.text}</h3>${hint ? `<p>${escape(hint)}</p>` : ''}${fields}
      ${note}
      <p class="aw-error" role="alert"></p>
      <div class="aw-actions"><button type="submit" class="aw-primary"${disabled ? ' disabled' : ''}>${info.submit ?? info.text}</button>
      <button type="button" data-cancel>取消</button></div>`;
    form.hidden = false;
    form.querySelector('input, textarea')?.focus();
  }

  function closeForm() {
    state.draft = null;
    pauseButton.disabled = false;
    form.hidden = true;
    clearUploadThumbnails(form);
    form.replaceChildren();
  }

  function readUploaded(data, field) {
    return data.getAll(field).filter(file => file instanceof File && file.name).map(file => ({
      file, key: crypto.randomUUID(), name: file.name, type: file.type, size: file.size
    }));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!state.draft || state.busy) return;
    const data = new FormData(form);
    const value = name => String(data.get(name) ?? '').trim();
    const collect = name => data.getAll(name).map(item => String(item).trim());
    const files = readUploaded(data, 'attachments');
    const quantityFiles = readUploaded(data, 'quantityFiles');
    const toMetadata = ({ key, name, type, size }) => ({ key, name, type, size });
    const units = collect('unit');
    const quantities = collect('quantity');
    const skus = collect('sku');
    const input = {
      title: value('title'), country: value('country'), order: value('order'), salesperson: value('salesperson'),
      customerCode: value('customerCode'), note: value('note'), checked: data.has('checked'),
      items: collect('material').map((material, index) => ({ material, sku: skus[index], quantity: quantities[index], unit: units[index] })),
      files: files.map(toMetadata), quantityFiles: quantityFiles.map(toMetadata)
    };
    void submitAction(state.draft, input, [...files, ...quantityFiles], form.querySelector('button[type=submit]'), form.querySelector('.aw-error'));
  });

  async function submitAction({ action, id, revision, actorId }, input, files, submit, errorOutput) {
    state.busy = true;
    rolePicker.disabled = search.disabled = submit.disabled = true;
    try {
      state.records = await saveApprovalRecords(db, files, current => {
        if (action !== 'start' && current.find(record => record.id === id)?.history.length !== revision) {
          throw Error('审批单已在其他标签页更新，请关闭表单后重新打开。');
        }
        return updateWorkflow(current, id, action, actorId, input, new Date().toISOString());
      });
      state.selected = keyFor(state.records[0]);
      if (action === 'pauseOrder' || action === 'unpauseOrder') {
        if (state.view === 'mine') state.view = 'all';
      } else if (action !== 'fillCustomerCode') {
        state.view = action === 'release' ? 'released' : 'all';
        search.value = '';
      }
      closeForm();
      render();
      say(actions[action].message);
      channel?.postMessage('updated');
    } catch (error) {
      const message = error.name === 'QuotaExceededError'
        ? '浏览器存储空间不足，请减少附件大小后重试。' : error.message;
      if (errorOutput) errorOutput.textContent = message;
      else say(message);
    } finally {
      state.busy = false;
      rolePicker.disabled = search.disabled = submit.disabled = false;
    }
  }

  bindAttachmentFields(form);
  bindSalesOrderOcr(form);
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !db || state.busy) return;
    const { view, id, action, file, mode, copy } = button.dataset;
    if (file) void openAttachment(file, mode);
    else if (copy) void copyOrderField(copy);
    else if (view || id) {
      if (view) state.view = view;
      if (id) state.selected = id;
      closeForm();
      say('');
      render();
      pick(view ? `[data-view="${view}"]` : `[data-id="${id}"]`)?.focus({ preventScroll: true });
      if (id && matchMedia('(max-width: 810px)').matches) detail.scrollIntoView({ block: 'start' });
    } else if (action) {
      if (['approve', 'confirm', 'release', 'pauseOrder', 'unpauseOrder'].includes(action)) void submitAction(actionContext(action), { note: '' }, [], button);
      else openForm(action);
    } else if (button.hasAttribute('data-cancel')) {
      closeForm();
      render();
    } else if (button.hasAttribute('data-add-material')) {
      const rows = pick('#aw-form-materials');
      rows.insertAdjacentHTML('beforeend', materialRow({ material: '', quantity: '', unit: '' }, true, state.role === 'purchase', true));
      rows.lastElementChild.querySelector('input').focus();
    } else if (button.hasAttribute('data-remove-row')) button.parentElement.remove();
  });
  search.addEventListener('input', () => { closeForm(); render(); });
  rolePicker.addEventListener('change', () => {
    state.user = testUsers.find(user => user.id === rolePicker.value) ?? testUsers[0];
    state.view = 'all';
    state.selected = null;
    search.value = '';
    if (viewer.open) viewer.close();
    closeForm();
    say('');
    render();
  });
  function setPreviewFullscreen(expanded) {
    viewer.classList.toggle('aw-preview-fullscreen', expanded);
    previewFullscreen.textContent = expanded ? '退出全屏' : '全屏';
  }

  function leavePreviewFullscreen() {
    setPreviewFullscreen(false);
    if (document.fullscreenElement === previewFrame) {
      void document.exitFullscreen().catch(() => {
        if (viewer.open && document.fullscreenElement === previewFrame) setPreviewFullscreen(true);
      });
    }
  }

  previewFullscreen.addEventListener('click', () => {
    if (viewer.classList.contains('aw-preview-fullscreen')) {
      leavePreviewFullscreen();
      return;
    }
    setPreviewFullscreen(true);
    if (document.fullscreenEnabled && previewFrame.requestFullscreen) {
      // Keep the viewport-sized dialog if the browser declines native fullscreen.
      void previewFrame.requestFullscreen().then(() => {
        if (!viewer.open || !viewer.classList.contains('aw-preview-fullscreen')) leavePreviewFullscreen();
      }).catch(() => {});
    }
  });
  previewFrame.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement !== previewFrame) setPreviewFullscreen(false);
  });
  viewer.addEventListener('cancel', event => {
    if (!viewer.classList.contains('aw-preview-fullscreen')) return;
    event.preventDefault();
    leavePreviewFullscreen();
  });
  viewer.addEventListener('close', () => {
    leavePreviewFullscreen();
    previewRequest += 1;
    disposePreview?.();
    disposePreview = null;
    previewDownload.removeAttribute('href');
  });

  async function start() {
    try {
      db = await openApprovalDatabase();
      [state.records, state.legacy] = await Promise.all([
        saveApprovalRecords(db, [], addPurchaseTestCases),
        readLegacyRecords(db)
      ]);
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel('design-file-approval-v2');
        channel.addEventListener('message', async () => {
          try {
            state.records = await readActiveRecords(db);
            if (!state.draft && !state.busy) render();
          } catch {
            say('审批列表暂时无法同步，请刷新页面。');
          }
        });
      }
      render();
    } catch (error) {
      say(error.message || '浏览器无法打开工作台存储。');
    }
  }
  void start();
}

workbench();
