// 五育并举是单页主题（页内按五条线分开列，不再按时间分页）。
// 旧地址 /five-education 与历史分页 /topics/five-education/page/N 都永久跳回主题页。
import { redirect } from "react-router";

export function loader() {
  throw redirect("/topics/five-education", 301);
}

export default function FiveEducationRedirect() {
  return null;
}
