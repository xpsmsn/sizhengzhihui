// AI生成
// The hot page's sections: one per site topic, in the order the page sets them (01, 02, …). The board's
// first entry is the lead and never repeats inside a section; a section without a topic is 其他要闻 and,
// unless the lead is in it, comes last whatever its score.
import type { HotEntryView, TopicLink } from "@aihot/contracts/site";

export interface HotSection {
  /** 1-based：页面上的 01、02… */
  no: number;
  /** null = 其他要闻 */
  topic: TopicLink | null;
  /** 要列出的条目（不含头条），按 rank 升序 */
  entries: HotEntryView[];
  /** 这个议题的全部条目数（含头条）：索引行的计数 */
  count: number;
  /** 头条所属议题：索引行标「头条」 */
  lead: boolean;
}
export interface HotLayout {
  lead: HotEntryView | null;
  sections: HotSection[];
  /** sections.length：导语里的「N 件事」 */
  topicCount: number;
}
const keyOf = (topic: TopicLink | null) => topic?.slug ?? "";
export function groupHot(entries: HotEntryView[]): HotLayout {
  const lead = entries[0] ?? null;
  if (!lead) return { lead: null, sections: [], topicCount: 0 };
  const leadKey = keyOf(lead.topic);
  const byKey = new Map<string, HotSection>();
  for (const e of [...entries].sort((a, b) => a.rank - b.rank)) {
    const key = keyOf(e.topic);
    const section = byKey.get(key) ?? { no: 0, topic: e.topic, entries: [], count: 0, lead: key === leadKey };
    section.count += 1;
    if (e.rank !== lead.rank) section.entries.push(e);
    byKey.set(key, section);
  }
  const others = [...byKey.values()]
    .filter((s) => !s.lead)
    .sort((a, b) => Number(a.topic === null) - Number(b.topic === null) || (a.entries[0]?.rank ?? 0) - (b.entries[0]?.rank ?? 0));
  const sections = [byKey.get(leadKey)!, ...others];
  sections.forEach((s, i) => { s.no = i + 1; });
  return { lead, sections, topicCount: sections.length };
}
