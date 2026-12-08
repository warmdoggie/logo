export const roles = {
  compliance: '法规',
  sales: '业务员',
  designer: '设计师',
  purchase: '采购跟单'
};

export const testUsers = [
  { id: 'compliance-zhou', role: 'compliance', name: '周翔' },
  { id: 'sales-chen', role: 'sales', name: '陈佳欣' },
  { id: 'sales-wu', role: 'sales', name: '吴月' },
  { id: 'sales-hou', role: 'sales', name: '侯新科' },
  { id: 'design-zhang', role: 'designer', name: '张鱼' },
  { id: 'design-zhao', role: 'designer', name: '赵雨婷' },
  { id: 'design-tang', role: 'designer', name: '汤华志' },
  { id: 'purchase', role: 'purchase' }
];

export const stages = {
  review: { label: '待法规审核', owner: 'compliance', step: 1 },
  disposition: { label: '待业务处理', owner: 'sales', step: 1 },
  waiting: { label: '等待业务确认', owner: 'sales', step: 1 },
  revision: { label: '待设计改稿', owner: 'designer', step: 1 },
  confirm: { label: '待业务最终确认', owner: 'sales', step: 2 },
  production: { label: '待设计制稿封版', owner: 'designer', step: 3 },
  released: { label: '已封版', owner: 'purchase', step: 5 },
  withdrawn: { label: '已撤销' }
};

export const currentVersion = record => record.versions.at(-1);
export const canStart = role => role === 'sales' || role === 'purchase';
export const fullQuantities = items => items.length > 0 && items.every(item =>
  item.material && item.unit && Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0);

export function canViewRecord(record, user) {
  if (user.role !== 'sales') return true;
  if (record.legacy) return false;
  return record.salespersonId ? record.salespersonId === user.id : record.salesperson?.trim() === user.name;
}

const quantityStages = new Set(['review', 'disposition', 'waiting', 'revision', 'confirm']);
const uploadLabels = { start: '上传客户确认稿', resubmit: '设计提交修改复核' };
const stageActions = {
  review: ['approve', 'return'],
  disposition: ['assign', 'keep', 'wait'],
  waiting: ['resume'],
  revision: ['resubmit'],
  confirm: ['confirm', 'requestRevision'],
  production: ['release', 'returnToSales']
};

export function availableActions(record, role) {
  if (record.legacy || record.paused || record.status === 'withdrawn' || record.status === 'released') return [];
  if (role === 'purchase') {
    return quantityStages.has(record.status) ? ['quantities', 'withdraw'] : ['withdraw'];
  }
  return stages[record.status].owner === role ? stageActions[record.status] : [];
}

export function orderPauseActions(record, role) {
  if (!record || record.legacy || record.status === 'withdrawn' || role !== 'sales') return [];
  return [record.paused ? 'unpauseOrder' : 'pauseOrder'];
}

export function canFillCustomerCode(record, role) {
  return Boolean(record && !record.legacy && record.status !== 'withdrawn' && !record.customerCode && canStart(role));
}

export function isVersionUpload(item, legacy) {
  return legacy
    ? ['提交审批', '提交新版本'].includes(item.label)
    : [uploadLabels.start, uploadLabels.resubmit].includes(item.label);
}

export function revisionInstruction(record) {
  if (record.decision?.note) return { source: '法规修改内容', text: record.decision.note };
  const lastInstruction = record.history.findLast(item => item.label === '业务安排设计修改' && item.note);
  return { source: '业务修改内容', text: lastInstruction?.note ?? '' };
}

export function updatePreviousWorkflow(record) {
  return record.status === 'review' && record.reviewKind === 'unchanged'
    ? { ...record, status: 'disposition' }
    : record;
}

function required(value, message) {
  if (!value) throw Error(message);
}

function validateItems(items) {
  required(items.length && items.every(item => item.material), '请填写每一行的采购物料。');
  const names = new Set(items.map(item => JSON.stringify([item.material.toLocaleLowerCase(), (item.sku ?? '').toLocaleLowerCase()])));
  required(names.size === items.length, '同一物料的 SKU 项应各不相同。');
  required(items.every(item => !item.quantity || (item.unit && Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0)),
    '请填写有效的采购数量和单位。');
}

function confirmBusiness(record, at) {
  required(fullQuantities(record.items), '请由采购跟单补齐采购数量和单位，再做最终确认。');
  return { number: currentVersion(record).number, items: record.items, at };
}

export function updateWorkflow(records, id, action, actorId, input, at) {
  const actor = testUsers.find(user => user.id === actorId);
  required(actor, '请先选择有效的测试身份。');
  const { role, name: actorName } = actor;
  const attribution = { role, actorId, actorName };
  const customerCode = input.customerCode?.trim() ?? '';
  if (action === 'start') {
    required(canStart(role), '请以业务员或采购跟单身份发起。');
    const enteredName = input.salesperson?.trim();
    const salesperson = role === 'sales' ? actor
      : testUsers.find(user => user.role === 'sales' && (enteredName ? user.name === enteredName : user.id === input.salespersonId));
    const salespersonName = salesperson?.name ?? enteredName;
    required(input.title && input.country && input.order && salespersonName, '请填写客户名、客户国家、销售单号与负责业务员。');
    required(salespersonName.length <= 80, '负责业务员姓名最多 80 字。');
    required(input.files.length, '请上传客户确认稿。');
    required(customerCode.length <= 80, '客户编号最多 80 字。');
    validateItems(input.items);
    if (role === 'purchase') required(fullQuantities(input.items), '请填写所有物料的采购数量及单位。');

    const id = records.reduce((max, record) => Math.max(max, record.id), 200) + 1;
    return [{
      id, title: input.title, order: input.order, country: input.country, status: 'review',
      salesperson: salespersonName, salespersonId: salesperson?.id ?? null,
      customerCode, items: input.items, quantityFiles: input.quantityFiles, reviewKind: 'initial', legalVersion: null,
      decision: null, confirmed: null, release: null,
      versions: [{ number: 1, at, files: input.files, note: input.note }],
      history: [{ label: uploadLabels.start, ...attribution, number: 1, at, note: input.note }]
    }, ...records];
  }

  const record = records.find(item => item.id === id);
  required(record && canViewRecord(record, actor), '无法处理这张审批单。');
  const permitted = action === 'fillCustomerCode' ? canFillCustomerCode(record, role)
    : [...availableActions(record, role), ...orderPauseActions(record, role)].includes(action);
  required(permitted, '该审批单已变更，请刷新后重新处理。');
  let next = { ...record };
  let number = currentVersion(record).number;
  let label;
  let evidence;
  let note = input.note;
  switch (action) {
    case 'fillCustomerCode':
      required(customerCode && customerCode.length <= 80, '请填写客户编号（最多 80 字）。');
      next.customerCode = customerCode;
      label = '补填客户编号';
      note = customerCode;
      break;
    case 'quantities':
      required(input.items.length >= record.items.length &&
        record.items.every((item, index) => item.material === input.items[index].material),
      '物料清单已变更，请重新打开审批单。');
      validateItems(input.items);
      required(fullQuantities(input.items), '请填写所有物料的采购数量及单位。');
      next.items = input.items;
      next.quantityFiles = input.quantityFiles.length ? input.quantityFiles : record.quantityFiles;
      label = '采购跟单登记采购数量';
      evidence = input.quantityFiles;
      break;
    case 'approve':
      next.status = 'confirm';
      next.legalVersion = number;
      next.decision = null;
      next.businessProceedVersion = null;
      label = '法规确认通过';
      break;
    case 'return': {
      required(note, '请填写法规要求修改的内容。');
      next.status = 'disposition';
      next.legalVersion = null;
      next.businessProceedVersion = null;
      next.decision = { kind: 'required', note, files: input.files, number };
      label = '法规退回修改';
      evidence = input.files;
      break;
    }
    case 'assign':
    case 'requestRevision':
      if (action === 'requestRevision') required(note, '请填写需要修改的内容。');
      next.status = 'revision';
      next.legalVersion = null;
      next.businessProceedVersion = null;
      next.confirmed = null;
      label = '业务安排设计修改';
      break;
    case 'keep':
      required(input.checked, '请确认沿用当前稿件与采购数量。');
      next.confirmed = confirmBusiness(record, at);
      next.status = 'production';
      next.businessProceedVersion = number;
      label = '业务确认通过，沿用原稿';
      break;
    case 'wait':
      required(note, '请填写需要进一步确认的事项。');
      next.status = 'waiting';
      label = '业务等待客户确认';
      break;
    case 'resume':
      next.status = 'disposition';
      label = '业务恢复处理';
      break;
    case 'resubmit':
      required(input.files.length, '请上传新版确认稿。');
      note = revisionInstruction(record).text;
      number += 1;
      next.status = 'review';
      next.reviewKind = 'revised';
      next.legalVersion = null;
      next.businessProceedVersion = null;
      next.decision = null;
      next.versions = [...record.versions, { number, at, files: input.files, note }];
      label = uploadLabels.resubmit;
      break;
    case 'confirm':
      required(record.legalVersion === number || record.businessProceedVersion === number,
        '请先完成当前版本的法规审核或业务沿用原稿确认。');
      next.status = 'production';
      next.confirmed = confirmBusiness(record, at);
      label = '业务确认稿件与数量';
      break;
    case 'returnToSales':
      required(note, '请填写需要业务再次确认的事项。');
      next.status = 'confirm';
      next.confirmed = null;
      label = '设计退回业务确认';
      break;
    case 'withdraw':
      next.status = 'withdrawn';
      label = '采购跟单撤销审批';
      break;
    case 'release':
      required((record.legalVersion === number || record.businessProceedVersion === number) && record.confirmed?.number === number,
        '请先完成当前稿件版本的业务确认。');
      next.status = 'released';
      next.release = { number, at };
      label = '设计师自检并封版';
      break;
    case 'pauseOrder':
      next.paused = true;
      label = '业务暂停订单';
      break;
    case 'unpauseOrder':
      next.paused = false;
      label = '业务取消暂停';
      break;
  }

  next.history = [...record.history, { label, ...attribution, number, at, note, files: evidence }];
  return [next, ...records.filter(item => item.id !== id)];
}
