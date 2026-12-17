// AI生成
// 事件归并的标题规则。
//
// 同一件事常被各渠道改写标题后各自发布：原文、部委解读、答记者问、媒体评论。正文指纹能接住
// 逐字转载，接不住改写过的标题，于是同一件事在列表里占好几席。这里提供一套确定性的标题比较，
// 供"近期关注"分席和政策解读聚合共用，避免两处各写一套、阈值慢慢漂移。
//
// 词表随行业而变：换一个行业站时，职务头衔、发文机构、发布动词、领域词都要换成该行业的说法。
// 只收任何时期都成立的说法，不放具体会议名或届次——否则换个热点就失效。

/** 标题相似度达到这个值才认为是同一件事。实测：同一件事的变体在 0.58 以上，不同事件在 0.45 以下。 */
export const TITLE_SIMILARITY = 0.55;

/** 太短的标题信息量不足，按标题合并会误伤，不参与比较。 */
export const TITLE_MIN_LENGTH = 10;

/**
 * 稳定的领域词：思政工作的常设议题，不是当下的热点词。
 * 命中的词用来判断"两条标题在谈同一个领域"，不参与主题归属；命中多个时取最长。
 */
export const EVENT_DOMAINS = [
  "从严治党", "党建", "思政课", "课程思政", "意识形态", "理论武装", "讲话精神",
  "就业", "毕业生", "生涯", "互联网", "网络", "新媒体", "心理", "资助", "奖助",
  "社会实践", "志愿服务", "辅导员", "班主任", "一站式", "数字化", "教材",
  "教师队伍", "师德", "评价", "学科", "马院", "开学第一课",
];

/** 刊物名不是"这份文件"，不能当事件键。 */
export const TITLE_PERIODICALS = new Set([
  "求是", "人民日报", "光明日报", "中国教育报", "红旗文稿", "学习时报", "经济日报", "新华社",
]);

/** 归一化时去掉的通用冗余片段：职务头衔、发文机构、发布动词。 */
export const TITLE_BOILER = [
  "党组书记", "党委副书记", "党委书记", "党组副书记", "副部长", "部长", "副主任", "主任",
  "教育部", "中共中央", "中办、国办", "中办", "国办", "国务院办公厅", "中国政府网",
  "接受人民日报采访", "接受新华社采访", "接受中央广播电视总台采访", "接受采访",
  "答新华社记者问", "答记者问", "答记者",
  "在《求是》撰文", "撰文阐述", "撰文",
  "发表重要讲话", "发表重要文章", "作出重要指示", "重要文章", "重要讲话", "重要指示",
  "强调", "指出", "表示", "杂志发表", "刊发",
];

const TITLE_PUNCT = /[，。、：；！？“”‘’（）()《》〈〉·—\-\s"']/g;

/** 归一化标题：去掉冗余片段与标点，只留下"谁 + 什么事"。 */
export function titleKey(title: string): string {
  let t = title;
  for (const b of TITLE_BOILER) t = t.split(b).join("");
  return t.replace(TITLE_PUNCT, "");
}

function bigrams(s: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i + 2 <= s.length; i++) set.add(s.slice(i, i + 2));
  return set;
}

/** 两个已归一化标题的二元组 Dice 系数。 */
export function titleDice(a: string, b: string): number {
  if (a.length < TITLE_MIN_LENGTH || b.length < TITLE_MIN_LENGTH) return 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter += 1;
  return inter === 0 ? 0 : (2 * inter) / (ga.size + gb.size);
}

/** 标题里的文件名，去掉刊物名。 */
export function fileNames(title: string): string[] {
  return [...title.matchAll(/《([^》]{2,60})》/g)]
    .map((m) => m[1]!.trim())
    .filter((n) => !TITLE_PERIODICALS.has(n));
}

/** 两条标题是否在讲同一份文件——引用同一份《…》就是同一件事的不同侧面。 */
export function shareFile(a: string, b: string): boolean {
  const fa = fileNames(a);
  if (fa.length === 0) return false;
  const fb = fileNames(b);
  return fa.some((f) => fb.includes(f));
}

/**
 * 只有以中文为主的标题才参与相似比较。这一层挡的是"共享长前缀但不是同一件事"的标题：
 * 系列编号、栏目名加序号、纯英文或代号标题。它们字面相近，语义上却各说各的，
 * 一旦被并进来，读者会以为漏读了内容。
 */
function chineseTitle(title: string): boolean {
  const han = (title.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  return han >= 6 && han / title.length >= 0.4;
}

/**
 * 标题点名的编号：年份、届次、文号、期次。
 * 这些是文件的身份，不是可省的修饰——"2027 届"和"2028 届"、"〔2026〕3 号"和"〔2027〕5 号"
 * 是两份不同的通知，字面却几乎一样，单靠二元组相似度会把它们并成一条。
 */
const NUMERIC_TOKEN = /\d{4}(?=年|届|年度)|\d{1,2}(?=届)|〔\d{4}〕\d+号|第\d{1,2}(?:届|次|批)/g;

/** 省级行政区。同一栏目的通知按省分开发布，标题只差一个省名。 */
const PROVINCES = [
  "内蒙古", "黑龙江", "北京", "天津", "河北", "山西", "辽宁", "吉林", "上海", "江苏", "浙江", "安徽",
  "福建", "江西", "山东", "河南", "湖北", "湖南", "广东", "广西", "海南", "重庆", "四川", "贵州",
  "云南", "西藏", "陕西", "甘肃", "青海", "宁夏", "新疆",
];

/** 标题里点名的学校。校名是主体的身份，不同学校的两条动态不是一件事。 */
const SCHOOL = /([\u4e00-\u9fa5]{2,8}?)(?:大学|学院|学校|中学|小学)/g;

/** 标题点名的可辨识对象：编号、省份、校名，按类别分开。 */
export function refsOf(title: string): { numbers: Set<string>; provinces: Set<string>; schools: Set<string> } {
  const numbers = new Set<string>();
  const provinces = new Set<string>();
  const schools = new Set<string>();
  for (const m of title.matchAll(NUMERIC_TOKEN)) numbers.add(m[0]);
  for (const p of PROVINCES) if (title.includes(p)) provinces.add(p);
  for (const m of title.matchAll(SCHOOL)) schools.add(m[1]!);
  return { numbers, provinces, schools };
}

/** 两边都点得出、却一个都不重合——这一类别下就是两份不同的文件。 */
function disjoint(a: Set<string>, b: Set<string>): boolean {
  return a.size > 0 && b.size > 0 && ![...a].some((ref) => b.has(ref));
}

/**
 * 两份标题点名的对象是否指向不同的人、地、文。
 * 逐类比较：省份不同（湖北/湖南）、校名不同（武汉大学/华中科技大学）、
 * 编号不同（2027 届/2028 届）任一类成立，就不是同一件事。
 * 只在一方点得出对象时放行——转写常省掉编号，交给相似度决定，宁可多比一次。
 */
function differentRefs(a: string, b: string): boolean {
  const ra = refsOf(a);
  const rb = refsOf(b);
  return disjoint(ra.numbers, rb.numbers) || disjoint(ra.provinces, rb.provinces) || disjoint(ra.schools, rb.schools);
}

/** 两条标题是否在讲同一件事。 */
export function titleSimilar(a: string, b: string): boolean {
  if (!chineseTitle(a) || !chineseTitle(b)) return false;
  if (differentRefs(a, b)) return false;
  return titleDice(titleKey(a), titleKey(b)) >= TITLE_SIMILARITY;
}

/** 标题里在谈哪个领域；命中多个时取最长（"从严治党"优先于"党建"）。 */
export function domainOf(title: string): string | null {
  const hits = EVENT_DOMAINS.filter((d) => title.includes(d));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * 标题里的发声主体（人名）。只在"头衔 + 姓名"或"姓名 + 动作"这两种中文标题的常见写法上取，
 * 取不到就不建主体键——宁可少并，也不把不同的人并到一起。
 */
const PERSON = /(?:副部长|部长|总书记|党委书记|党组书记|书记|主任|校长|院长)([\u4e00-\u9fa5]{2,3})(?=[谈在：撰接强指发就对说表])|^([\u4e00-\u9fa5]{2,4})(?=在|谈|：|撰|接|强|指|发|对|就|说|表)/;

export function personOf(title: string): string | null {
  const m = PERSON.exec(title);
  return m?.[1] ?? m?.[2] ?? null;
}

/**
 * 同一发声主体谈同一领域，无论标题措辞差多远，都算同一件事——比如同一位部长在不同媒体上
 * 谈学校党建。两个条件缺一不可：只有主体相同（同一个人谈不同领域）或只有领域相同
 * （不同人谈同一领域）都不合并。
 */
export function sameVoice(a: string, b: string): boolean {
  const pa = personOf(a);
  const da = domainOf(a);
  if (!pa || !da) return false;
  return pa === personOf(b) && da === domainOf(b);
}
