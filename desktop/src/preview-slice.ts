import type { BlockSnapshot, SliceSnapshot } from "@blocksuite/store";

export interface Preview { snapshot: SliceSnapshot; truncated: boolean }
export interface PreviewItem {
  id: string; version: string; status: "empty" | "off" | "waiting" | "ready";
  preview?: Preview; thumbnails: Record<string, string>;
}
export interface CacheInfo { bytes: number; failed: boolean }
export const previewBytes = 16 * 1024;
const encoder = new TextEncoder();
export const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// 行内格式可以把符号、整数、小数和单位分成多个 Delta。截取和排版共享连续文本的边界。
// 中文计量词在单位结束时停下，避免把“2026年市场预计…”整句包进不可换行的数值。
const measure = /(?:个百分点|百分點|基点|基點|人民币|美元|欧元|日元|港币|港元|英镑|千瓦时|千瓦|瓦时|平方公里|平方米|立方米|平方千米|英尺|英寸|盎司|毫升|毫克|纳米|公斤|公顷|公里|小时|分钟|年度|季度|个月|[年月日天周季时分秒元股手吨克米升瓦度台辆套件个家人户份枚倍点次亩笔张])/u;
const symbol = /(?:(?!\p{Script=Han})[\p{L}\p{M}\p{No}°℃℉⁺⁻㍱-㏿])+(?:\^[-+]?\d+)?/u;
// 单位可以混用中文与字母。连接符两侧都只识别短而完整的单位串；遇到连续长句时
// 优先用已知计量词收口，陌生单位也保守保护一小段，不能把整句当成不可换行内容。
const letter = /(?:(?![至到])[\p{L}\p{M}\p{No}°℃℉⁺⁻㍱-㏿])/u.source;
const operator = /[/／⁄·⋅×*]/u.source;
const calendar = /(?:年[度份]?|季度|月份)(?=\p{Script=Han})/u.source;
const unit = "(?:" + calendar + "|" + letter + "{1,8}(?![\\p{L}\\p{M}\\p{No}⁺⁻^])|" +
  measure.source + "|" + symbol.source + "|" + letter + "{1,8}|[%％‰\\p{Sc}])";
// 数字后的英文冠词、连词和常见谓语属于下一段叙述，不能随数字整段省略。
const prose = /(?!\s+(?:[Tt]he|a|an|and|or|of|for|to|is|was|were|are|[Ww]e|[Tt]hey|[Oo]ur|with|from|by|at|will|has|have|had|saw|[Rr]evenue|[Ee]arnings|[Ss]ales|[Pp]rofits?)\b)/u.source;
const currency = "(?:\\p{Sc}|人民币|美元|欧元|日元|港币|港元|RMB|" + Intl.supportedValuesOf("currency").join("|") + ")";
const sign = /(?:[+＋−–－-]\s*)?/u.source;
// 空格只连接完整的三位数组，避免把并列年份或换行后的数字并入前一项。
const integer = /(?:\p{Nd}{1,3}(?:[ \u00a0\u202f]\p{Nd}{3})+(?!\p{Nd})|\p{Nd}+(?:[,，]\p{Nd}+)*)/u.source;
const exponent = /(?:(?:[eE]|[ \u00a0\u202f]*×[ \u00a0\u202f]*10\^)[+＋−－-]?\p{Nd}+|(?:[ \u00a0\u202f]*×[ \u00a0\u202f]*10)?[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/u.source;
const number = integer + /(?:[.．]\p{Nd}+)?/u.source + exponent;
const compound = "(?:" + prose + "\\s*" + unit + ")?(?:\\s*" + operator + "\\s*(?:" + number + "\\s*)?" + unit + ")*";
const value = sign + "(?:" + currency + "\\s*" + sign + ")?" + number;
const amount = value + "(?:\\s*(?:[十百千]?[万萬]?[亿億]|[十百千]?[万萬]|[十百千](?!瓦)))?" + compound;
export const quantity = new RegExp(amount + "(?:\\s*[–—~～至到－-]\\s*" + amount + ")?", "gu");
type Run = { insert: string; attributes?: Record<string, unknown> };
type Rich = string | { delta: Run[] };
type Axis = Record<string, { order: string }>;
interface Table { rows: Axis; columns: Axis; cells: Record<string, { text?: Rich }> }

function prefix(value: Rich, limit: number, cell = false) {
  const text = typeof value === "string" ? value : value.delta.map(run => run.insert).join("");
  const ends = [0];
  for (const { segment, index } of graphemes.segment(text)) {
    if (ends.length > limit) break;
    ends.push(index + segment.length);
  }
  if (ends.at(-1) === text.length) return { value, used: ends.length - 1, cut: false };
  let used = cell ? Math.max(0, limit - 1) : limit;
  if (cell && /\p{Nd}/u.test(text)) used = 0;
  for (const match of text.matchAll(quantity)) {
    if (match.index >= ends[used]!) break;
    if (match.index + match[0].length > ends[used]!) {
      while (used && ends[used]! > match.index) used--;
      break;
    }
  }
  let left = ends[used]!;
  const suffix = cell && limit ? "…" : "";
  used += suffix.length;
  if (typeof value === "string") return { value: value.slice(0, left) + suffix, used, cut: true };
  const delta: Run[] = [];
  for (const run of value.delta) {
    if (!left) break;
    delta.push({ ...run, insert: run.insert.slice(0, left) });
    left -= delta.at(-1)!.insert.length;
  }
  if (suffix) delta.push({ insert: suffix });
  return { value: { ...value, delta }, used, cut: true };
}

const ordered = (axis: Axis) => Object.entries(axis).sort(([, a], [, b]) =>
  a.order === b.order ? 0 : a.order < b.order ? -1 : 1);

export function limitPreview(source: SliceSnapshot): Preview {
  const snapshot = { ...source, content: [] as BlockSnapshot[] };
  const fits = () => encoder.encode(JSON.stringify(snapshot)).length <= previewBytes;
  let remaining = 600, blocks = 0, images = 0, tables = 0, truncated = false;

  function table(block: BlockSnapshot) {
    const { rows, columns, cells } = block.props as unknown as Table;
    const top = ordered(rows), axis = ordered(columns), left = axis.slice(0, 4);
    if (!top.length || !left.length) return false;
    // 不能只留下数值，把尾部的计量口径裁掉。
    for (const [column] of axis.slice(4)) {
      const header = cells[top[0]![0] + ":" + column]?.text;
      const label = typeof header === "string" ? header : header?.delta.map(run => run.insert).join("");
      if (label && /单位|單位|币种|幣種|货币|貨幣|\b(?:units?|currency)\b/i.test(label)) return false;
    }
    const limited: Table = { columns: Object.fromEntries(left), rows: {}, cells: {} };
    block.props = { ...block.props, ...limited };
    truncated = top.length > 4 || left.length < Object.keys(columns).length;
    for (const [row, info] of top.slice(0, 4)) {
      const next: Table["cells"] = {};
      let cost = 0;
      for (const [column] of left) {
        const key = row + ":" + column;
        const current = cells[key];
        if (current?.text === undefined) continue;
        const part = prefix(current.text, 40, true);
        if (part.cut && (!Object.keys(limited.rows).length || column === left[0]![0])) {
          truncated = true;
          return !!Object.keys(limited.rows).length;
        }
        truncated ||= part.cut;
        next[key] = { ...current, text: part.value };
        cost += part.used;
      }
      limited.rows[row] = info;
      Object.assign(limited.cells, next);
      if (cost > remaining || !fits()) {
        delete limited.rows[row];
        for (const key of Object.keys(next)) delete limited.cells[key];
        truncated = true;
        break;
      }
      remaining -= cost;
    }
    return !!Object.keys(limited.rows).length;
  }

  function append(input: BlockSnapshot[], target: BlockSnapshot[]) {
    for (const item of input) {
      if (truncated || ++blocks > 16 || !remaining || (item.flavour === "affine:image" && ++images > 2) ||
          (item.flavour === "affine:table" && ++tables > 1)) { truncated = true; return; }
      const block: BlockSnapshot = { ...item, children: [], props: { ...item.props } };
      target.push(block);
      if (item.flavour === "affine:table") {
        if (!table(block)) { target.pop(); truncated = true; return; }
      } else {
        for (const key of ["text", "caption", "name"]) {
          const value = item.props[key] as Rich | undefined;
          if (!value) continue;
          let part = prefix(value, remaining);
          block.props[key] = part.value;
          if (!fits()) {
            let lo = 0, hi = part.used;
            while (lo < hi) {
              const mid = Math.ceil((lo + hi) / 2);
              block.props[key] = prefix(value, mid).value;
              if (fits()) lo = mid;
              else hi = mid - 1;
            }
            part = prefix(value, lo);
            block.props[key] = part.value;
          }
          remaining -= part.used;
          truncated ||= part.cut;
        }
        if (!fits()) { target.pop(); truncated = true; return; }
      }
      append(item.children, block.children);
    }
  }
  append(source.content, snapshot.content);
  return { snapshot, truncated };
}

export function imageIds(snapshot: SliceSnapshot) {
  const ids = new Set<string>();
  function scan(blocks: BlockSnapshot[]) {
    for (const block of blocks) {
      if (block.flavour === "affine:image") ids.add(String(block.props.sourceId));
      scan(block.children);
    }
  }
  scan(snapshot.content);
  return [...ids];
}
