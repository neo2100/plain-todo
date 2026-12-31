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

const MAX_INDENT = 6;

function SortableBlock({ id, data, children }) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({ id, data });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };
  return (
    <div ref={setNodeRef} style={style} className="relative flex items-start">
      <button
        {...attributes}
        {...listeners}
        data-testid="drag-handle"
        className="mt-1 ml-0 sm:-ml-6 mr-1 flex h-5 w-5 items-center justify-center text-muted-foreground/40 hover:text-foreground cursor-grab active:cursor-grabbing opacity-100 sm:opacity-0 sm:group-hover/day:opacity-100 transition-opacity touch-none"
        title="Drag to reorder"
        aria-label="Drag to reorder"
      >
        <GripVertical className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

export default function DayEditor({ date, content, viewMode, onChange, onMoveToBacklog }) {
  const [lines, setLines] = useState(() => parseContent(content));
  const inputsRef = useRef([]);
  const focusTarget = useRef(null);
  const touchStart = useRef(null);
  const [revealedDeleteIndex, setRevealedDeleteIndex] = useState(null);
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

  const handleTaskTouchStart = (e, i) => {
    const touch = e.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
    setRevealedDeleteIndex((current) => current === i ? current : null);
  };

  const handleTaskTouchEnd = (e, i) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      setRevealedDeleteIndex(dx < 0 ? i : null);
    }
  };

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
    const indent = type === "heading" ? 0 : base.indent || 0;
    next.splice(i + 1, 0, { type, text: "", indent, done: false });
    focusTarget.current = { index: i + 1, pos: 0 };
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
    onMoveToBacklog(task.text, serializeLines(notes));
    const next = lines.slice();
    next.splice(i, end - i);
    commit(next.length ? next : []);
  };

  const onKeyDown = (e, i) => {
    const el = e.target;
    if (e.key === "Enter") {
      e.preventDefault();
      const pos = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, pos);
      const after = el.value.slice(pos);
      const cur = lines[i];
      const nextType = cur.type === "task" ? "task" : cur.type === "bullet" ? "bullet" : "text";
      const next = lines.slice();
      next[i] = { ...cur, text: before };
      next.splice(i + 1, 0, { type: nextType, text: after, indent: cur.type === "heading" ? 0 : cur.indent || 0, done: false });
      focusTarget.current = { index: i + 1, pos: 0 };
      commit(next);
    } else if (e.key === "Backspace") {
      const pos = el.selectionStart ?? 0;
      if (pos === 0) {
        if (lines[i].type === "task" && el.value === "") {
          e.preventDefault();
          removeLine(i);
          setRevealedDeleteIndex(null);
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
      <Textarea
        data-testid="plain-editor"
        value={content}
        onChange={(e) => onChange(e.target.value)}
        placeholder={"# Section title\n[ ] a task\n  - a note under it\n[ ] another task\nhttps://a-link.com"}
        className="editor-input min-h-[120px] text-sm leading-7 rounded-none border-0 focus-visible:ring-0 px-0 py-0 shadow-none"
        rows={Math.max(4, (content || "").split("\n").length + 1)}
      />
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
            onFocus={() => setRevealedDeleteIndex(null)}
            spellCheck={false}
            placeholder="Section title…"
            className="editor-input font-cabinet font-bold text-base tracking-tight uppercase text-foreground/80"
          />
          <button data-testid="insert-line-btn" onClick={() => addLineAfter(i, "text")} className="text-muted-foreground hover:text-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity" title="Add line below">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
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
            onFocus={() => setRevealedDeleteIndex(null)}
            className="editor-input text-sm leading-6 py-1 h-6"
          />
        </div>
      );
    }
    return (
      <div
        className="group flex items-start gap-2.5"
        style={{ paddingLeft: `${(line.indent || 0) * 22}px` }}
        onTouchStart={line.type === "task" ? (e) => handleTaskTouchStart(e, i) : undefined}
        onTouchEnd={line.type === "task" ? (e) => handleTaskTouchEnd(e, i) : undefined}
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
          onFocus={() => setRevealedDeleteIndex((current) => current === i ? current : null)}
          spellCheck={false}
          placeholder={line.type === "task" ? "task…" : line.type === "bullet" ? "note…" : ""}
          className={`editor-input text-sm leading-6 py-0.5 ${line.type === "task" && line.done ? "line-through text-muted-foreground/60" : "text-foreground"}`}
        />
        <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity pt-[2px]">
          <button data-testid="insert-line-btn" onClick={() => addLineAfter(i, "text")} className="text-muted-foreground hover:text-foreground" title="Add line below (type - for a note, # for a section)">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
          {url && (
            <a href={url} target="_blank" rel="noreferrer" data-testid="open-link-btn" className="text-muted-foreground hover:text-foreground" title="Open link">
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
            </a>
          )}
          {line.type === "task" && onMoveToBacklog && (
            <button data-testid="move-to-backlog-btn" onClick={() => moveGroupToBacklog(i)} className="text-muted-foreground hover:text-foreground" title="Move to backlog">
              <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
          {line.type === "task" && (
            <button
              data-testid="delete-task-btn"
              onClick={() => {
                removeLine(i);
                setRevealedDeleteIndex(null);
              }}
              onFocus={() => setRevealedDeleteIndex(i)}
              className={`inline-flex h-6 w-6 items-center justify-center text-muted-foreground hover:text-foreground transition-opacity ${
                revealedDeleteIndex === i
                  ? "opacity-100 pointer-events-auto"
                  : "opacity-0 pointer-events-none"
              } sm:opacity-0 sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-focus-within:pointer-events-auto`}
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

  return (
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
          <SortableBlock key={blockIds[pos]} id={blockIds[pos]} data={{ date, pos, type: "block" }}>
            <div className="space-y-0.5">
              {block.lines.map((line, k) => (
                <div key={block.start + k}>{renderRow(line, block.start + k)}</div>
              ))}
            </div>
          </SortableBlock>
        ))}
      </SortableContext>

      <div className="flex items-center gap-4 pt-2 opacity-100 sm:opacity-0 sm:group-hover/day:opacity-100 transition-opacity">
        <button data-testid="add-task-btn" onClick={() => addLineAfter(lines.length - 1, "task")} className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors">
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> task
        </button>
        <button data-testid="add-bullet-btn" onClick={() => addLineAfter(lines.length - 1, "bullet")} className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors">
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> note
        </button>
        <button data-testid="add-section-btn" onClick={() => addLineAfter(lines.length - 1, "heading")} className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors">
          <Hash className="h-3.5 w-3.5" strokeWidth={1.5} /> section
        </button>
      </div>
    </div>
  );
}
