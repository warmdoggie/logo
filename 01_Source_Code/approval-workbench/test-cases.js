import { updateWorkflow } from './workflow.js';

const purchaseTestCases = [
  {
    title: '测试 · 眉胶彩盒', country: '美国', order: 'QA-PUR-001', customerCode: 'QA-C001', salespersonId: 'sales-chen',
    file: 'brow-carton', fileName: '测试_眉胶彩盒_V1.pdf',
    items: [{ material: '眉胶彩盒', sku: 'BR-01', quantity: '5000', unit: '个' }]
  },
  {
    title: '测试 · 唇釉标签', country: '加拿大', order: 'QA-PUR-002', customerCode: 'QA-C002', salespersonId: 'sales-wu',
    file: 'lip-labels', fileName: '测试_唇釉标签_V1.pdf',
    items: [
      { material: '唇釉标签', sku: 'LP-001', quantity: '3000', unit: '张' },
      { material: '唇釉标签', sku: 'LP-002', quantity: '2500', unit: '张' }
    ]
  },
  {
    title: '测试 · 修容礼盒', country: '英国', order: 'QA-PUR-003', customerCode: 'QA-C003', salespersonId: 'sales-hou',
    file: 'contour-kit', fileName: '测试_修容礼盒_V1.pdf',
    items: [
      { material: '修容礼盒', sku: 'CT-KIT', quantity: '1200', unit: '套' },
      { material: '礼盒说明卡', sku: 'CT-CARD', quantity: '1200', unit: '张' }
    ]
  }
];

export function addPurchaseTestCases(records) {
  const at = new Date().toISOString();
  return purchaseTestCases.reduce((current, { file, fileName, ...input }) => {
    if (current.some(record => record.order === input.order)) return current;
    return updateWorkflow(current, null, 'start', 'purchase', {
      ...input,
      note: '测试案例，用于演示审批流转。',
      quantityFiles: [],
      files: [{ key: input.order + '-V1', name: fileName, type: 'application/pdf', url: './test-attachments/' + file + '.pdf' }]
    }, at);
  }, records);
}
