// AI生成
// 标题归并的互斥规则：字面几乎一样、实际是两份不同文件的通知，不能被并成一条。
// 这类误并会让读者以为只发了一条，属于静默漏稿，因此单列回归测试。
import assert from "node:assert/strict";
import test from "node:test";
import { refsOf, titleSimilar } from "@aihot/industry/merge";

test("不同省份的同栏目通知不合并", () => {
  assert.equal(
    titleSimilar("湖北省教育厅关于做好2027届高校毕业生就业工作的通知", "湖南省教育厅关于做好2028届高校毕业生就业工作的通知"),
    false,
  );
  assert.equal(
    titleSimilar("湖北省2026年高校思政课教学展示活动圆满结束", "湖南省2026年高校思政课教学展示活动圆满结束"),
    false,
  );
});

test("不同届次与不同文号不合并", () => {
  assert.equal(
    titleSimilar("教育部关于做好2027届全国普通高校毕业生就业工作的通知", "教育部关于做好2028届全国普通高校毕业生就业工作的通知"),
    false,
  );
  assert.equal(
    titleSimilar(
      "教育部办公厅关于公布2026年度高校思想政治工作质量提升综合改革与精品建设项目名单的通知",
      "教育部办公厅关于公布2027年度高校思想政治工作质量提升综合改革与精品建设项目名单的通知",
    ),
    false,
  );
});

test("不同学校的两条动态不合并", () => {
  assert.equal(titleSimilar("武汉大学举办2026年辅导员素质能力大赛", "华中科技大学举办2026年辅导员素质能力大赛"), false);
  assert.equal(titleSimilar("南京林业大学举办首届校城融合高质量发展大会", "北京林业大学举办首届校城融合高质量发展大会"), false);
});

test("同一件事的转写仍然合并", () => {
  assert.equal(
    titleSimilar(
      "《求是》杂志发表习近平总书记重要文章《使互联网成为思想引领、道德培育、文化传承的重要阵地》",
      "《求是》刊发习近平总书记重要文章《使互联网成为思想引领、道德培育、文化传承的重要阵地》",
    ),
    true,
  );
  assert.equal(titleSimilar("教育部印发通知部署2027届全国普通高校毕业生就业工作", "教育部部署2027届高校毕业生就业工作"), true);
  assert.equal(
    titleSimilar("中办、国办印发《关于深入推进基础教育高质量发展的意见》", "中办国办印发意见部署17项重点任务推进基础教育高质量发展"),
    true,
  );
});

test("一方点得出对象、另一方没有时交给相似度判断", () => {
  // 转写常把编号省掉，此时不应因“编号缺失”直接判成不同文件；
  // 相似度低于阈值才不合并。
  assert.equal(titleSimilar("教育部关于做好2027届高校毕业生就业工作的通知", "高校毕业生就业工作视频会议召开"), false);
});

test("refsOf 按类别提取编号、省份与校名", () => {
  const refs = refsOf("湖北省教育厅关于做好2027届高校毕业生就业工作的通知");
  assert.deepEqual([...refs.numbers], ["2027"]);
  assert.deepEqual([...refs.provinces], ["湖北"]);
  const school = refsOf("武汉大学举办第七届辅导员素质能力大赛");
  assert.deepEqual([...school.schools], ["武汉"]);
  assert.deepEqual([...school.numbers], []);
});
