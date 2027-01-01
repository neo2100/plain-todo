import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  parseContent, serializeLines, parseBlocks, groupEnd, toggleTaskCascade, firstUrl,
} from "@/lib/parser";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDroppable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Plus, Archive, ExternalLink, GripVertical, Hash, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const MAX_INDENT = 6;

function SortableBlock({ id, data, isHeading, children }) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({ id, data });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };
  return (
    <div ref={setNodeRef} style={style} className="relative flex items-start">
      <button
        {...attributes}
        {...listeners}
        data-testid="drag-handle"
        className={`${isHeading ? "mt-6" : "mt-1"} ms-0 sm:-ms-6 me-1 flex h-5 w-5 items-center justify-center text-muted-foreground/40 hover:text-foreground cursor-grab active:cursor-grabbing opacity-100 sm:opacity-0 sm:group-hover/day:opacity-100 transition-opacity touch-none`}
        title="Drag to reorder"
        aria-label="Drag to reorder"
      >
        <GripVertical className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

function DeleteDayButton({ date, content, onDeleteDay }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isEmpty = !(content || "").trim();

  const deleteDay = async () => {
    setDeleting(true);
    const deleted = await onDeleteDay(date);
    setDeleting(false);
    if (deleted) setDialogOpen(false);
  };

  const requestDelete = () => {
    if (isEmpty) {
      deleteDay();
    } else {
      setDialogOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid="delete-day-btn"
        onClick={requestDelete}
        disabled={deleting}
        className="inline-flex h-6 w-8 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-destructive disabled:opacity-50 opacity-100 sm:opacity-0 sm:group-hover/day:opacity-100 sm:group-focus-within/day:opacity-100 transition-opacity"
        title="Delete day"
        aria-label={`Delete day ${date}`}
      >
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>
      <AlertDialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this day?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the day and all of its content.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                deleteDay();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete day
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default function DayEditor({ date, content, viewMode, onChange, onDeleteDay, onMoveToBacklog, onMoveSectionToBacklog }) {
  const [lines, setLines] = useState(() => parseContent(content));
  const [activeLineIndex, setActiveLineIndex] = useState(null);
  const inputsRef = useRef([]);
  const focusTarget = useRef(null);
  const { setNodeRef: setDayDropRef, isOver: isDayOver } = useDroppable({ id: `day:${date}`, data: { date, type: "day" } });

  useEffect(() => {
    if (serializeLines(lines) !== (content || "")) setLines(parseContent(content));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  useLayoutEffect(() => {
    if (focusTarget.current != null) {
      const { index, pos } = focusTarget.current;
      const el = inputsRef.current[index];
      if (el) {
        el.focus();
        if (pos != null) { try { el.setSelectionRange(pos, pos); } catch {} }
      }
      focusTarget.current = null;
    }
  });

  const commit = (next) => { setLines(next); onChange(serializeLines(next)); };

  const updateText = (i, text, caret = null) => {
    const cur = lines[i];
    let line = { ...cur, text };
    let removed = 0;
    let converted = false;
    // Inline conversion: '# ' -> section, '- ' -> bullet, '[] ' -> task.
    if (cur.type !== "heading") {
      let m;
      if ((m = text.match(/^#\s/))) {
        line = { type: "heading", text: text.slice(m[0].length), indent: 0 };
        removed = m[0].length; converted = true;
      } else if (cur.type !== "bullet" && (m = text.match(/^[-*]\s/))) {
        line = { type: "bullet", text: text.slice(m[0].length), indent: cur.indent || 0 };
        removed = m[0].length; converted = true;
      } else if (cur.type !== "task" && (m = text.match(/^\[[ xX]?\]\s/))) {
        line = { type: "task", done: false, text: text.slice(m[0].length), indent: cur.indent || 0 };
        removed = m[0].length; converted = true;
      }
    }
    if (line.type === "blank" && text !== "") line.type = "text";
    const next = lines.slice();
    next[i] = line;
    if (converted && caret != null) focusTarget.current = { index: i, pos: Math.max(0, caret - removed) };
    commit(next);
  };

  const toggleDone = (i) => commit(toggleTaskCascade(lines, i));

  const setIndent = (i, delta, caret = null) => {
    const next = lines.slice();
    if (next[i].type === "heading") return;
    const indent = Math.max(0, Math.min(MAX_INDENT, (next[i].indent || 0) + delta));
    next[i] = { ...next[i], indent };
    if (caret != null) focusTarget.current = { index: i, pos: caret };
    commit(next);
  };

  const addLineAfter = (i, type) => {
    const next = lines.slice();
    const base = i >= 0 ? next[i] : { indent: 0 };
    const indent = type === "heading" || type === "task" ? 0 : base.indent || 0;
    let taskInsertAt = i;
    if (type === "task" && base.type === "task") {
      for (let index = i; index >= 0; index--) {
        if (next[index].type === "heading") break;
        if (next[index].type === "task" && (next[index].indent || 0) === 0) {
          taskInsertAt = index;
          break;
        }
      }
    }
    const insertAt = type === "task" && base.type === "task" ? groupEnd(next, taskInsertAt) : i + 1;
    next.splice(insertAt, 0, { type, text: "", indent, done: false });
    focusTarget.current = { index: insertAt, pos: 0 };
    commit(next);
  };

  const addSubtaskAfter = (i) => {
    const next = lines.slice();
    const parent = next[i];
    const insertAt = groupEnd(next, i);
    next.splice(insertAt, 0, {
      type: "task",
      text: "",
      indent: Math.min(MAX_INDENT, (parent.indent || 0) + (parent.indent ? 0 : 1)),
      done: false,
    });
    focusTarget.current = { index: insertAt, pos: 0 };
    commit(next);
  };

  const removeLine = (i) => {
    const next = lines.slice();
    const prevText = i > 0 ? next[i - 1].text : "";
    next.splice(i, 1);
    if (i > 0) focusTarget.current = { index: i - 1, pos: prevText.length };
    else if (next.length > 0) focusTarget.current = { index: 0, pos: 0 };
    commit(next.length ? next : []);
  };

  const moveGroupToBacklog = (i) => {
    const end = groupEnd(lines, i);
    const task = lines[i];
    const notes = lines.slice(i + 1, end).map((l) => ({ ...l, indent: Math.max(0, (l.indent || 0) - (task.indent || 0)) }));
    const sectionName = lines.slice(0, i).reverse().find((line) => line.type === "heading")?.text || "";
    onMoveToBacklog(task.text, serializeLines(notes), sectionName);
    const next = lines.slice();
    next.splice(i, end - i);
    commit(next.length ? next : []);
  };

  const sectionEnd = (i) => {
    let end = i + 1;
    while (end < lines.length && lines[end].type !== "heading") end++;
    return end;
  };

  const removeSection = (i) => {
    const next = lines.slice();
    next.splice(i, sectionEnd(i) - i);
    commit(next.length ? next : []);
    setActiveLineIndex(null);
  };

  const moveSectionToBacklog = (i) => {
    const end = sectionEnd(i);
    onMoveSectionToBacklog(lines[i].text, lines.slice(i + 1, end));
    removeSection(i);
  };

  const onKeyDown = (e, i) => {
    const el = e.target;
    if (e.key === "Enter") {
      e.preventDefault();
      const cur = lines[i];
      if (cur.type === "heading") {
        const next = lines.slice();
        next.splice(i + 1, 0, { type: "task", text: "", indent: 0, done: false });
        focusTarget.current = { index: i + 1, pos: 0 };
        commit(next);
        return;
      }
      const pos = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, pos);
      const after = el.value.slice(pos);
      const nextType = cur.type === "task" ? "task" : cur.type === "bullet" ? "bullet" : "text";
      const next = lines.slice();
      next[i] = { ...cur, text: before };
      next.splice(i + 1, 0, { type: nextType, text: after, indent: cur.type === "heading" ? 0 : cur.indent || 0, done: false });
      focusTarget.current = { index: i + 1, pos: 0 };
      commit(next);
    } else if (e.key === "Backspace") {
      const selectionStart = el.selectionStart ?? 0;
      const selectionEnd = el.selectionEnd ?? selectionStart;
      if (selectionStart === 0 && selectionEnd === 0) {
        if (lines[i].type === "task" && el.value === "") {
          e.preventDefault();
          removeLine(i);
          setActiveLineIndex(null);
        } else if (lines[i].text === "" && lines.length > 1) { e.preventDefault(); removeLine(i); }
        else if (i > 0) {
          e.preventDefault();
          const next = lines.slice();
          const prev = next[i - 1];
          const mergePos = prev.text.length;
          next[i - 1] = { ...prev, text: prev.text + lines[i].text };
          next.splice(i, 1);
          focusTarget.current = { index: i - 1, pos: mergePos };
          commit(next);
        }
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      setIndent(i, e.shiftKey ? -1 : 1, el.selectionStart ?? el.value.length);
    } else if (e.key === "ArrowUp" && i > 0) {
      const el2 = inputsRef.current[i - 1];
      if (el2) { e.preventDefault(); el2.focus(); }
    } else if (e.key === "ArrowDown" && i < lines.length - 1) {
      const el2 = inputsRef.current[i + 1];
      if (el2) { e.preventDefault(); el2.focus(); }
    }
  };

  // ---- Plain-text mode ----
  if (viewMode === "plain") {
    return (
      <>
        <div className="flex justify-end">
          <DeleteDayButton date={date} content={content} onDeleteDay={onDeleteDay} />
        </div>
        <Textarea
          data-testid="plain-editor"
          value={content}
          onChange={(e) => onChange(e.target.value)}
          placeholder={"# Section title\n[ ] a task\n  - a note under it\n[ ] another task\nhttps://a-link.com"}
          className="editor-input min-h-[120px] text-sm leading-7 rounded-none border-0 focus-visible:ring-0 px-0 py-0 shadow-none"
          rows={Math.max(4, (content || "").split("\n").length + 1)}
        />
      </>
    );
  }

  const renderRow = (line, i) => {
    const url = firstUrl(line.text);
    if (line.type === "heading") {
      return (
        <div className="group flex items-center gap-2 mt-6 mb-1">
          <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" strokeWidth={2} />
          <input
            ref={(el) => (inputsRef.current[i] = el)}
            data-testid="line-input"
            value={line.text}
            onChange={(e) => updateText(i, e.target.value, e.target.selectionStart)}
            onKeyDown={(e) => onKeyDown(e, i)}
            onFocus={() => setActiveLineIndex(i)}
            onBlur={() => setActiveLineIndex((current) => current === i ? null : current)}
            spellCheck={false}
            placeholder="Section title…"
            className="editor-input font-cabinet font-bold text-base tracking-tight uppercase text-foreground/80"
          />
          <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            {onMoveSectionToBacklog && (
              <button
                data-testid="move-section-to-backlog-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => moveSectionToBacklog(i)}
                className="inline-flex h-6 w-8 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                title="Move section to backlog"
                aria-label="Move section to backlog"
              >
                <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            )}
            <button
              data-testid="delete-section-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => removeSection(i)}
              className="inline-flex h-6 w-8 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
              title="Delete section and its tasks"
              aria-label="Delete section and its tasks"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      );
    }
    if (line.type === "blank") {
      return (
        <div className="group flex items-start">
          <input
            ref={(el) => (inputsRef.current[i] = el)}
            data-testid="line-input"
            value={line.text}
            onChange={(e) => updateText(i, e.target.value, e.target.selectionStart)}
            onKeyDown={(e) => onKeyDown(e, i)}
            onFocus={() => setActiveLineIndex(i)}
            onBlur={() => setActiveLineIndex((current) => current === i ? null : current)}
            className="editor-input text-sm leading-6 py-1 h-6"
          />
        </div>
      );
    }
    return (
      <div
        className="group flex items-start gap-2.5"
        style={{ paddingInlineStart: `${(line.indent || 0) * 22}px` }}
      >
        <div className="pt-[3px] w-4 flex-shrink-0 flex justify-center">
          {line.type === "task" ? (
            <Checkbox
              data-testid="todo-checkbox"
              checked={line.done}
              onCheckedChange={() => toggleDone(i)}
              className="rounded-none h-4 w-4 border-foreground/40 data-[state=checked]:bg-foreground data-[state=checked]:border-foreground"
            />
          ) : line.type === "bullet" ? (
            <span className="text-muted-foreground select-none leading-6 text-sm">•</span>
          ) : (
            <span className="select-none leading-6" />
          )}
        </div>
        <input
          ref={(el) => (inputsRef.current[i] = el)}
          data-testid="line-input"
          value={line.text}
          onChange={(e) => updateText(i, e.target.value, e.target.selectionStart)}
          onKeyDown={(e) => onKeyDown(e, i)}
          onFocus={() => setActiveLineIndex(i)}
          onBlur={() => setActiveLineIndex((current) => current === i ? null : current)}
          spellCheck={false}
          placeholder={line.type === "task" ? "task…" : line.type === "bullet" ? "note…" : ""}
          className={`editor-input text-sm leading-6 py-0.5 ${line.type === "task" && line.done ? "line-through text-muted-foreground/60" : "text-foreground"}`}
        />
        <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity pt-[2px]">
          {url && (
            <a href={url} target="_blank" rel="noreferrer" data-testid="open-link-btn" className="text-muted-foreground hover:text-foreground" title="Open link">
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
            </a>
          )}
          {line.type === "task" && onMoveToBacklog && (
            <button data-testid="move-to-backlog-btn" onClick={() => moveGroupToBacklog(i)} className="inline-flex h-6 w-8 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground" title="Move to backlog" aria-label="Move to backlog">
              <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
          {line.type === "task" && (
            <button
              data-testid="delete-task-btn"
              onClick={() => {
                removeLine(i);
              }}
              className="relative ms-1 inline-flex h-6 w-8 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground transition-opacity before:absolute before:start-0 before:top-1 before:bottom-1 before:w-px before:bg-border sm:opacity-0 sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-focus-within:pointer-events-auto"
              title="Delete task"
              aria-label="Delete task"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>
    );
  };

  const blocks = parseBlocks(lines);
  const blockIds = blocks.map((_, pos) => `${date}#${pos}`);
  const sectionEndIndexes = new Set(
    lines.flatMap((line, index) => (
      index === lines.length - 1 || lines[index + 1].type === "heading" ? [index] : []
    )),
  );

  return (
    <>
      <div className="flex justify-end">
        <DeleteDayButton date={date} content={content} onDeleteDay={onDeleteDay} />
      </div>
      <div ref={setDayDropRef} className={`space-y-0.5 rounded-none transition-colors ${isDayOver ? "ring-2 ring-foreground/30 ring-inset" : ""}`} data-testid={`day-drop-${date}`}>
        {lines.length === 0 && (
          <button
            data-testid="empty-add-task"
            onClick={() => { focusTarget.current = { index: 0, pos: 0 }; commit([{ type: "task", text: "", indent: 0, done: false }]); }}
            className="text-sm font-mono text-muted-foreground/60 hover:text-foreground transition-colors py-1"
          >
            <span className="opacity-60">[ ]</span> add your first task…
          </button>
        )}

        <SortableContext items={blockIds} strategy={verticalListSortingStrategy}>
          {blocks.map((block, pos) => (
          <SortableBlock key={blockIds[pos]} id={blockIds[pos]} data={{ date, pos, type: "block" }} isHeading={block.lines[0].type === "heading"}>
              <div className="space-y-1">
              {block.lines.map((line, k) => (
                  <div key={block.start + k}>
                    {renderRow(line, block.start + k)}
                    {(activeLineIndex === block.start + k || sectionEndIndexes.has(block.start + k)) && (
                      <div className="flex items-center gap-4 ps-6 pt-1">
                        <button
                          data-testid="add-task-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addLineAfter(block.start + k, "task")}
                          className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> task
                        </button>
                        {line.type === "task" && (
                          <button
                            data-testid="add-subtask-btn"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => addSubtaskAfter(block.start + k)}
                            className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> subtask
                          </button>
                        )}
                        <button
                          data-testid="add-bullet-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addLineAfter(block.start + k, "bullet")}
                          className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> note
                        </button>
                        <button
                          data-testid="add-section-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addLineAfter(block.start + k, "heading")}
                          className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <Hash className="h-3.5 w-3.5" strokeWidth={1.5} /> section
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
          </SortableBlock>
          ))}
        </SortableContext>
      </div>
    </>
  );
}
