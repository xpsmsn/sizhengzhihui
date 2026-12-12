import { redirect } from "react-router";
import { webModules } from "../../modules";

export function loader() {
  throw redirect(webModules().find((m) => m.admin?.landing)?.admin?.landing ?? "/admin/sources");
}

export default function AdminIndex() {
  return null;
}
