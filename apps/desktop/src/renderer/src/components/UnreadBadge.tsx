export function UnreadBadge({ count }: { count: number }): React.JSX.Element | null {
  return count > 0 ? <span className="chat-badge">{count > 99 ? '99+' : count}</span> : null;
}
