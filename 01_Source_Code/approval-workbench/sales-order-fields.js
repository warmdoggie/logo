export const salesOrderFields = {
  title: { label: '客户名', aliases: ['客户名称', '客户名', 'Customer Name'] },
  country: { label: '客户国家', aliases: ['客户国家/地区', '客户国家', '客户所在国家', '客户国别', 'Customer Country'] },
  order: { label: '系统销售单号', aliases: ['系统销售订单编号', '系统销售订单号', '系统销售单号', '销售订单编号', '销售订单号', '销售单编号', '销售单号', '订单单号', 'Sales Order Number', 'Sales Order No.', 'Sales Order No'] },
  salesperson: { label: '负责业务员', aliases: ['负责业务员姓名', '负责业务员', '业务员姓名', '业务员', '业务人员', 'Salesperson', 'Sales Representative'] },
  customerCode: { label: '客户编号', aliases: ['客户编号', '客户编码', '客户代码', 'Customer Code', 'Customer ID'] }
};

const boundaries = ['收货国家', '发货国家', '目的国家', '目的国', '采购订单号', '采购单号', '客户订单号', '客户单号', '订单单别', '订单日期',
  '销售日期', '单据日期', '制单人', '交易币种', '币种', '联系方式', '电话', '传真', '客户地址', '收货地址', '送货地址', '数量', '备注',
  '税号', '税种', '汇率', '部门', '出货工厂', '价格说明', '付款条件', '审核码',
  'Shipping Country', 'Destination Country', 'Purchase Order No.', 'Order Date', 'Currency'];
const normalizeLabel = value => value.toLowerCase().replace(/\s+/g, '');
const aliases = Object.entries(salesOrderFields).flatMap(([field, info]) => info.aliases.map(alias => [alias, field]));
const labelFields = new Map(aliases.map(([alias, field]) => [normalizeLabel(alias), field]));
const labelPattern = new RegExp(
  [...aliases.map(([alias]) => alias), ...boundaries]
    .sort((a, b) => b.length - a.length)
    .map(alias => /\p{Script=Han}/u.test(alias)
      ? [...alias].map(char => char.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')).join('\\s*')
      : '(?<![a-z])' + alias.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+') + '(?![a-z])'
    ).join('|'), 'giu'
);

function readRows(blocks) {
  const words = (blocks ?? []).flatMap(block =>
    block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)));
  const rows = [];
  for (const word of words.filter(word => word.text.trim()).sort((a, b) => a.bbox.y0 - b.bbox.y0)) {
    const { y0, y1 } = word.bbox;
    const mid = (y0 + y1) / 2;
    const last = rows.at(-1);
    if (last && Math.abs(mid - last.mid) <= Math.max(last.height, y1 - y0) * .55) {
      last.words.push(word);
      last.height = Math.max(last.height, y1 - y0);
    } else {
      rows.push({ mid, height: y1 - y0, words: [word] });
    }
  }
  return rows.map(row => {
    let text = '';
    const words = row.words.sort((a, b) => a.bbox.x0 - b.bbox.x0).map(word => {
      if (text) text += ' ';
      const start = text.length;
      text += word.text.trim();
      return { ...word, start, end: text.length };
    });
    const labels = [...text.matchAll(labelPattern)].map(match => ({
      field: labelFields.get(normalizeLabel(match[0])),
      start: match.index,
      end: match.index + match[0].length,
      x: words.find(word => word.end > match.index).bbox.x0
    }));
    return { ...row, text, words, labels };
  });
}

function readValue(row, label, nextLabel, following) {
  let end = nextLabel?.start ?? row.text.length;
  const inlineWords = row.words.filter(word => word.end > label.end && word.start < end);
  // Keep words in the same cell when OCR misses a label in the next column.
  const nextCell = inlineWords.find((word, index) => index > 0 &&
    word.bbox.x0 - inlineWords[index - 1].bbox.x1 > row.height * 2.4 &&
    /[\p{L}\p{N}]/u.test(row.text.slice(label.end, word.start)));
  if (nextCell) end = nextCell.start;
  const clean = text => text.replace(/^[\s:：,，|｜=]+/, '').replace(/[\s|｜]+$/, '')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  const inline = clean(row.text.slice(label.end, end));
  if (inline) {
    const words = row.words.filter(word => word.end > label.end && word.start < end && /[\p{L}\p{N}]/u.test(word.text));
    return { text: inline, confidence: Math.min(...words.map(word => word.confidence)) };
  }
  if (!following || following.labels.length || following.mid - row.mid > row.height * 3) return null;
  const words = following.words.filter(word => word.bbox.x0 >= label.x - row.height &&
    word.bbox.x0 < (nextLabel ? nextLabel.x - row.height * .5 : Infinity));
  const first = words[0];
  if (!first || first.bbox.x0 > label.x + row.height * 2.5) return null;
  return {
    text: clean(words.map(word => word.text).join(' ')),
    confidence: Math.min(...words.map(word => word.confidence))
  };
}

export function extractSalesOrderFields(blocks) {
  const rows = readRows(blocks);
  const candidates = new Map();
  const seen = new Set();
  function addCandidate(field, text, confidence, fromErp = false) {
    const values = candidates.get(field) ?? new Map();
    if (!values.has(text) || confidence > values.get(text).confidence) {
      values.set(text, { confidence, fromErp });
    }
    candidates.set(field, values);
  }
  for (const [index, row] of rows.entries()) {
    for (const [position, label] of row.labels.entries()) {
      if (!label.field) continue;
      seen.add(label.field);
      const value = readValue(row, label, row.labels[position + 1], rows[index + 1]);
      if (!value?.text) continue;
      const { text, confidence } = value;
      // This ERP places a K-prefixed six-digit code and the customer name in the same cell.
      const combinedCustomer = label.field === 'customerCode' && /^(K(?:\s*[0-9]){6})\s*(.*\p{L}.*)$/iu.exec(text);
      if (combinedCustomer) {
        addCandidate('customerCode', combinedCustomer[1].replace(/\s/g, ''), confidence, true);
        addCandidate('title', combinedCustomer[2], confidence, true);
        seen.add('title');
      } else {
        const nameOnly = label.field === 'salesperson' && /^[0-9]+\s*(\p{Script=Han}{2,12})$/u.exec(text);
        addCandidate(label.field, nameOnly ? nameOnly[1] : text, confidence, Boolean(nameOnly));
      }
    }
  }
  const values = {};
  const review = new Set();
  for (const [field, matches] of candidates) {
    if (matches.size !== 1) continue;
    const [[value, { confidence, fromErp }]] = matches;
    const isCode = field === 'order' || field === 'customerCode';
    const needsReview = confidence < (isCode ? 80 : 72);
    if (needsReview && (!fromErp || confidence < 65)) continue;
    const valid = isCode ? /^[A-Z0-9][A-Z0-9._/-]{0,79}$/i.test(value)
      : /[\p{L}]/u.test(value) && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’().,+/-]{0,99}$/u.test(value);
    if (!valid) continue;
    values[field] = value;
    if (needsReview) review.add(field);
  }
  return { values, seen, review };
}
