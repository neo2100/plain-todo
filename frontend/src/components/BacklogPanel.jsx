import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Plus, ArrowUpRight, X, Archive, Hash, GripVertical, ChevronUp, ChevronDown,
} from "lucide-react";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuShortcut, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

function toDateStr(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function SortableBacklogRow({ id, data, children }) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({ id, data });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      className="group/backlog-row relative flex items-start"
    >
      <button
        {...attributes}
        {...listeners}
        data-testid="backlog-drag-handle"
        className="mt-2 flex h-5 w-5 flex-shrink-0 items-center justify-center text-muted-foreground/40 hover:text-foreground cursor-grab active:cursor-grabbing opacity-100 sm:opacity-0 sm:group-hover/backlog-row:opacity-100 transition-opacity touch-none"
        title="Drag to reorder"
        aria-label="Drag to reorder backlog item"
      >
        <GripVertical className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export default function BacklogPanel({
  items, onChange, onMoveToToday, onMoveToDate, today = toDateStr(new Date()), panelId,
}) {
  const [draft, setDraft] = useState("");
  const [datePickerTarget, setDatePickerTarget] = useState(null);
  const { setNodeRef, isOver } = useDroppable({ id: `backlog:drop:${panelId}` });

  const addItem = () => {
    const text = draft.trim();
    if (!text) return;
    onChange([...items, { id: Math.random().toString(36).slice(2, 12), text, done: false, notes: "", type: "task" }]);
    setDraft("");
  };

  const addSection = () => {
    const text = draft.trim();
    if (!text) return;
    onChange([...items, { id: Math.random().toString(36).slice(2, 12), text, done: false, notes: "", type: "section" }]);
    setDraft("");
  };

  const updateItem = (id, patch) => onChange(items.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  const removeItem = (id) => onChange(items.filter((it) => it.id !== id));
  const sectionNameAt = (index) => {
    for (let i = index - 1; i >= 0; i--) {
      if (items[i].type === "section") return items[i].text;
    }
    return "";
  };
  const sectionItemsAt = (index) => {
    let end = index + 1;
    while (end < items.length && items[end].type !== "section") end++;
    return items.slice(index + 1, end);
  };
  const taskBoundsAt = (index) => {
    let start = 0;
    for (let i = index - 1; i >= 0; i--) {
      if (items[i].type === "section") {
        start = i + 1;
        break;
      }
    }
    let end = index + 1;
    while (end < items.length && items[end].type !== "section") end++;
    return { start, end: end - 1 };
  };
  const moveTaskTo = (index, destination) => {
    const { start, end } = taskBoundsAt(index);
    const target = Math.max(start, Math.min(end, destination));
    if (target !== index) onChange(arrayMove(items, index, target));
  };
  const moveTaskBy = (index, delta) => moveTaskTo(index, index + delta);
  const moveToBoundary = (index, direction) => {
    if (items[index].type !== "section") {
      const { start, end } = taskBoundsAt(index);
      moveTaskTo(index, direction === "top" ? start : end);
      return;
    }
    let end = index + 1;
    while (end < items.length && items[end].type !== "section") end++;
    const section = items.slice(index, end);
    const remaining = items.filter((_, itemIndex) => itemIndex < index || itemIndex >= end);
    remaining.splice(direction === "top" ? 0 : remaining.length, 0, ...section);
    onChange(remaining);
  };
  const moveSectionBy = (index, delta) => {
    let end = index + 1;
    while (end < items.length && items[end].type !== "section") end++;
    if (delta < 0 && index > 0) {
      let previousStart = index - 1;
      while (previousStart > 0 && items[previousStart - 1].type !== "section") previousStart--;
      const previous = items.slice(previousStart, index);
      onChange([
        ...items.slice(0, previousStart),
        ...items.slice(index, end),
        ...previous,
        ...items.slice(end),
      ]);
    } else if (delta > 0 && end < items.length) {
      let nextEnd = end + 1;
      while (nextEnd < items.length && items[nextEnd].type !== "section") nextEnd++;
      onChange([
        ...items.slice(0, index),
        ...items.slice(end, nextEnd),
        ...items.slice(index, end),
        ...items.slice(nextEnd),
      ]);
    }
  };
  const removeSectionGroup = (index) => {
    let end = index + 1;
    while (end < items.length && items[end].type !== "section") end++;
    onChange(items.filter((_, itemIndex) => itemIndex < index || itemIndex >= end));
  };

  return (
    <div
      ref={setNodeRef}
      className={`h-full flex flex-col transition-colors ${isOver ? "ring-2 ring-foreground ring-inset bg-accent/40" : ""}`}
      data-testid="backlog-panel"
    >
      <div className="flex items-center gap-2 mb-6">
        <Archive className="h-4 w-4" strokeWidth={1.5} />
        <h2 className="font-cabinet font-bold text-lg tracking-tight">Backlog</h2>
        <span className="ms-auto text-xs font-mono text-muted-foreground">{items.filter((item) => item.type !== "section").length}</span>
      </div>

      <div className="flex items-center gap-2 mb-4 border border-border">
        <input
          data-testid="backlog-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addItem()}
          placeholder="park a task for later…"
          className="editor-input text-sm px-3 py-2.5"
        />
        <button data-testid="backlog-add-btn" onClick={addItem} className="px-3 py-2.5 text-muted-foreground hover:text-foreground transition-colors">
          <Plus className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <button data-testid="backlog-add-section-btn" onClick={addSection} className="px-3 py-2.5 text-muted-foreground hover:text-foreground transition-colors" title="Add section">
          <Hash className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto thin-scroll -me-2 pe-2">
        {items.length === 0 && (
          <p className="text-sm font-mono text-muted-foreground/60 py-4">
            Nothing parked. Drag a task here, or use the archive icon, to remember it for later.
          </p>
        )}
        <SortableContext items={items.map((it) => `backlog:${panelId}:${it.id}`)} strategy={verticalListSortingStrategy}>
        {items.map((it, index) => {
          if (it.type === "section") {
            const sectionItems = sectionItemsAt(index);
            return (
              <SortableBacklogRow key={it.id} id={`backlog:${panelId}:${it.id}`} data={{ type: "backlogItem", index }}>
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                    <div className="flex items-center gap-2 py-2 border-b border-border/50">
                      <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" strokeWidth={2} />
                      <input
                        data-testid="backlog-section-input"
                        value={it.text}
                        onChange={(e) => updateItem(it.id, { text: e.target.value })}
                        placeholder="Section title…"
                        className="editor-input font-cabinet font-bold text-sm tracking-tight uppercase text-foreground/80"
                      />
                      <button
                        data-testid="backlog-section-move-btn"
                        onClick={() => {
                          onMoveToToday({ ...it, items: sectionItems });
                          removeSectionGroup(index);
                        }}
                        className="text-muted-foreground hover:text-foreground"
                        title="Move section to today"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                      <button data-testid="backlog-section-delete-btn" onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))} className="text-muted-foreground hover:text-destructive" title="Remove section">
                        <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem onSelect={() => moveSectionBy(index, -1)} disabled={index === 0}>
                      Move section up
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => moveSectionBy(index, 1)} disabled={index + 1 + sectionItems.length >= items.length}>
                      Move section down
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => moveToBoundary(index, "top")}>
                      Move section to top
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => moveToBoundary(index, "bottom")}>
                      Move section to bottom
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              </SortableBacklogRow>
            );
          }
          const url = it.text.match(/https?:\/\/[^\s)]+/)?.[0];
          const noteLines = (it.notes || "").split("\n").filter((l) => l.trim() !== "");
          return (
            <SortableBacklogRow key={it.id} id={`backlog:${panelId}:${it.id}`} data={{ type: "backlogItem", index }}>
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <div className="group py-2 border-b border-border/50">
                    <div className="flex items-start gap-2.5">
                      <Checkbox
                        data-testid="backlog-checkbox"
                        checked={it.done}
                        onCheckedChange={(v) => updateItem(it.id, { done: !!v })}
                        className="rounded-none h-4 w-4 mt-0.5 border-foreground/40 data-[state=checked]:bg-foreground data-[state=checked]:border-foreground"
                      />
                      <input
                        data-testid="backlog-item-input"
                        value={it.text}
                        onChange={(e) => updateItem(it.id, { text: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.ctrlKey && e.key === "ArrowUp") {
                            e.preventDefault();
                            moveToBoundary(index, "top");
                          } else if (e.ctrlKey && e.key === "ArrowDown") {
                            e.preventDefault();
                            moveToBoundary(index, "bottom");
                          }
                        }}
                        spellCheck={false}
                        className={`editor-input text-sm leading-6 ${it.done ? "line-through text-muted-foreground/60" : ""}`}
                      />
                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity mt-0.5">
                        <button
                          data-testid="backlog-move-up-btn"
                          onClick={() => moveTaskBy(index, -1)}
                          disabled={index <= taskBoundsAt(index).start}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                          title="Move task up"
                          aria-label="Move task up"
                        >
                          <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          data-testid="backlog-move-down-btn"
                          onClick={() => moveTaskBy(index, 1)}
                          disabled={index >= taskBoundsAt(index).end}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                          title="Move task down"
                          aria-label="Move task down"
                        >
                          <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        {url && (
                          <a href={url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" title="Open link">
                            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </a>
                        )}
                        <button data-testid="backlog-move-today-btn" onClick={() => { onMoveToToday(it, sectionNameAt(index)); removeItem(it.id); }} className="text-muted-foreground hover:text-foreground" title="Move to today">
                          <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button data-testid="backlog-delete-btn" onClick={() => removeItem(it.id)} className="text-muted-foreground hover:text-destructive" title="Delete">
                          <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>
                    {noteLines.length > 0 && (
                      <div className="ps-6 mt-1 space-y-0.5">
                        {noteLines.map((nl, k) => (
                          <p key={k} className="text-xs font-mono text-muted-foreground truncate">{nl}</p>
                        ))}
                      </div>
                    )}
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem onSelect={() => moveToBoundary(index, "top")}>
                    Move task to top of section
                    <ContextMenuShortcut>Ctrl+↑</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => moveToBoundary(index, "bottom")}>
                    Move task to bottom of section
                    <ContextMenuShortcut>Ctrl+↓</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => moveTaskBy(index, -1)} disabled={index <= taskBoundsAt(index).start}>
                    Move task up one
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => moveTaskBy(index, 1)} disabled={index >= taskBoundsAt(index).end}>
                    Move task down one
                  </ContextMenuItem>
                  {onMoveToDate && (
                    <ContextMenuItem
                      data-testid="backlog-add-to-future-date"
                      onSelect={() => setDatePickerTarget({ item: it, sectionName: sectionNameAt(index) })}
                    >
                      Add to a future date…
                    </ContextMenuItem>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            </SortableBacklogRow>
          );
        })}
        </SortableContext>
      </div>
      <Dialog
        open={Boolean(datePickerTarget)}
        onOpenChange={(open) => {
          if (!open) setDatePickerTarget(null);
        }}
      >
        <DialogContent className="w-auto max-w-[calc(100vw-2rem)] rounded-none p-0">
          <DialogHeader className="px-4 pt-4">
            <DialogTitle>Add task to a future date</DialogTitle>
            <DialogDescription>Select a day to schedule “{datePickerTarget?.item.text}”.</DialogDescription>
          </DialogHeader>
          <Calendar
            mode="single"
            disabled={(date) => toDateStr(date) <= today}
            onSelect={(date) => {
              if (!datePickerTarget || !date || toDateStr(date) <= today) return;
              onMoveToDate(datePickerTarget.item, datePickerTarget.sectionName, toDateStr(date));
              removeItem(datePickerTarget.item.id);
              setDatePickerTarget(null);
            }}
            initialFocus
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
