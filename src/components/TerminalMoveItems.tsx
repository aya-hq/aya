interface Props {
  ids: string[];
  id: string;
  vertical: boolean;
  onMove: (orderedIds: string[], index: number) => void;
}

export function TerminalMoveItems({ ids, id, vertical, onMove }: Props) {
  const index = ids.indexOf(id);
  const item = (label: string, target: number) => (
    <button type="button" role="menuitem" tabIndex={-1} className="aya-context-menu-item"
      disabled={index < 0 || target < 0 || target === index || target >= ids.length}
      onClick={() => {
        const ordered = [...ids];
        ordered.splice(index, 1);
        ordered.splice(target, 0, id);
        onMove(ordered, target);
      }}>
      {label}
    </button>
  );
  return <>
    {item(vertical ? "Move up" : "Move left", index - 1)}
    {item(vertical ? "Move down" : "Move right", index + 1)}
    {item("Move to Start", 0)}
  </>;
}
