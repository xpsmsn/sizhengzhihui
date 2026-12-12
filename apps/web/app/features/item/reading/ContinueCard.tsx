import { IconArrowUpRight, IconCopy } from "../../../components/icons";

export function ContinueCard({ url, label = "打开原文", endMark, lead, onCopy, fallback }: {
  url: string;
  label?: string;
  endMark: string;
  lead: string;
  onCopy: () => void;
  fallback?: React.ReactNode;
}) {
  return <section className="reading-continue" aria-label="继续阅读原文"><div className="reading-endmark">{endMark}</div><h2 className="reading-continue-title">继续阅读原文</h2><p className="reading-continue-lead">{lead}</p><div className="reading-continue-row"><a href={url} target="_blank" rel="noopener noreferrer" className="reading-go">{label}<IconArrowUpRight size={14} /></a><button type="button" onClick={onCopy} className="reading-copy"><IconCopy size={14} />复制链接</button></div><p className="reading-url">原文链接：<span className="mono break-all">{url}</span></p>{fallback && <p className="reading-fallback">{fallback}</p>}</section>;
}
