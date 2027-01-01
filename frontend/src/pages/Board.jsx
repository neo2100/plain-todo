import { useCallback, useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import {
  DndContext, PointerSensor, TouchSensor, useSensor, useSensors, closestCenter,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { parseContent, parseBlocks, blocksToLines, serializeLines } from "@/lib/parser";
import Header from "@/components/Header";
import DayEditor from "@/components/DayEditor";
import FileEditor from "@/components/FileEditor";
import HelpSheet from "@/components/HelpSheet";
import BacklogPanel from "@/components/BacklogPanel";
import SettingsDialog from "@/components/SettingsDialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Loader2 } from "lucide-react";

function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DEFAULT_SETTINGS = {
  rollover_enabled: true,
  carry_weekdays: [0, 1, 2, 3, 4, 5, 6],
  carry_completed: false,
  interval_mode: "daily",
  interval_days: 1,
};

const AUTOSAVE_DEBOUNCE_MS = 1200;
const newBacklogId = () => Math.random().toString(36).slice(2, 12);

function appendBacklogTask(items, text, notes = "", sectionName = "", done = false) {
  const task = { id: newBacklogId(), text, done, notes, type: "task" };
  if (!sectionName) return [...items, task];

  const normalizedName = sectionName.trim().toLocaleLowerCase();
  const sectionIndex = items.findIndex(
    (item) => item.type === "section" && item.text.trim().toLocaleLowerCase() === normalizedName,
  );
  if (sectionIndex < 0) {
    return [...items, { id: newBacklogId(), text: sectionName, done: false, notes: "", type: "section" }, task];
  }

  let sectionEnd = sectionIndex + 1;
  while (sectionEnd < items.length && items[sectionEnd].type !== "section") sectionEnd++;
  return [...items.slice(0, sectionEnd), task, ...items.slice(sectionEnd)];
}

function ensureBacklogSection(items, sectionName) {
  const normalizedName = sectionName.trim().toLocaleLowerCase();
  const exists = items.some(
    (item) => item.type === "section" && item.text.trim().toLocaleLowerCase() === normalizedName,
  );
  return exists
    ? items
    : [...items, { id: newBacklogId(), text: sectionName, done: false, notes: "", type: "section" }];
}

function DayHeader({ date }) {
  const d = parseISO(date);
  const label = format(d, "EEE, dd MMM yyyy");
  let badge = null;
  if (date === localDate(0)) badge = "Today";
  else if (date === localDate(-1)) badge = "Yesterday";
  else if (date > localDate(0)) badge = "Planned";
  return (
    <div className="flex items-baseline gap-3 mb-5">
      <h2 className="font-cabinet font-bold text-2xl tracking-tight" data-testid="day-title">{label}</h2>
      {badge && <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 bg-foreground text-background">{badge}</span>}
    </div>
  );
}

export default function Board({ direction, onDirectionChange }) {
  const { user, logout } = useAuth();
  const [loading, setLoading] = useState(true);
  const [spaces, setSpaces] = useState([]);
  const [activeSpaceId, setActiveSpaceId] = useState(null);
  const [days, setDays] = useState([]);
  const [hasMoreDays, setHasMoreDays] = useState(false);
  const [visibleDayCount, setVisibleDayCount] = useState(1);
  const [visibleFutureDayCount, setVisibleFutureDayCount] = useState(0);
  const [loadingPreviousDays, setLoadingPreviousDays] = useState(false);
  const [backlog, setBacklog] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem("pt_view") || "rich");
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [spaceMembers, setSpaceMembers] = useState([]);
  const [spaceInvitations, setSpaceInvitations] = useState([]);
  const [spaceManagementLoading, setSpaceManagementLoading] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [backlogSheetOpen, setBacklogSheetOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState("saved"); // saved | saving | error
  const saveTimers = useRef({});
  const pending = useRef({});
  const spaceIdRef = useRef(null);
  const viewModeRef = useRef(viewMode);
  const canvasRef = useRef(null);
  const lastScrollTop = useRef(0);
  const loadingOlderDays = useRef(false);
  const today = localDate(0);
  viewModeRef.current = viewMode;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  useEffect(() => localStorage.setItem("pt_view", viewMode), [viewMode]);

  const flushAll = useCallback(() => {
    Object.keys(pending.current).forEach((key) => {
      clearTimeout(saveTimers.current[key]);
      const { date, spaceId, content } = pending.current[key];
      delete pending.current[key];
      api.put(`/days/${date}`, { content }, { params: { space_id: spaceId } }).catch(() => {});
    });
  }, []);

  useEffect(() => () => flushAll(), [flushAll]);

  const loadBoard = useCallback(async (spaceId) => {
    setLoading(true);
    try {
      const { data } = await api.get(`/board`, {
        params: { date: today, space_id: spaceId, include_all_days: viewModeRef.current === "file" },
      });
      if (spaceIdRef.current !== spaceId) return;
      setDays(data.days);
      setHasMoreDays(Boolean(data.has_more_days));
      setVisibleDayCount(viewModeRef.current === "file" ? data.days.length : 1);
      setVisibleFutureDayCount(0);
      setBacklog(data.backlog.items || []);
      setSettings({ ...DEFAULT_SETTINGS, ...(data.settings || {}) });
    } catch (e) {
      if (spaceIdRef.current === spaceId) toast.error("Failed to load this Space.");
    } finally {
      if (spaceIdRef.current === spaceId) setLoading(false);
    }
  }, [today]);

  const initializeSpaces = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/spaces");
      const nextSpaces = data.spaces || [];
      if (!nextSpaces.length) throw new Error("No Spaces are available for this account.");
      const rememberedId = localStorage.getItem(`pt_space_${user?.user_id}`);
      const selected = nextSpaces.find((space) => space.space_id === rememberedId)
        || nextSpaces.find((space) => space.is_default)
        || nextSpaces[0];
      setSpaces(nextSpaces);
      setActiveSpaceId(selected.space_id);
      spaceIdRef.current = selected.space_id;
      localStorage.setItem(`pt_space_${user?.user_id}`, selected.space_id);
      await loadBoard(selected.space_id);
    } catch (e) {
      toast.error("Failed to load your Spaces.");
      setLoading(false);
    }
  }, [loadBoard, user?.user_id]);

  useEffect(() => { initializeSpaces(); }, [initializeSpaces]);

  const switchSpace = async (spaceId) => {
    if (!spaceId || spaceId === spaceIdRef.current) return;
    flushAll();
    spaceIdRef.current = spaceId;
    setActiveSpaceId(spaceId);
    setSearch("");
    localStorage.setItem(`pt_space_${user?.user_id}`, spaceId);
    await loadBoard(spaceId);
  };

  const changeViewMode = async (nextMode) => {
    if (nextMode === viewMode) return;
    if (nextMode === "file" && hasMoreDays) {
      const spaceId = spaceIdRef.current;
      setLoading(true);
      try {
        const { data } = await api.get(`/board`, {
          params: { date: today, space_id: spaceId, include_all_days: true },
        });
        if (spaceIdRef.current !== spaceId) return;
        const currentDays = new Map(days.map((day) => [day.date, day]));
        const allDays = data.days.map((day) => {
          const localDay = currentDays.get(day.date);
          const pendingSave = pending.current[`${spaceId}:${day.date}`];
          return pendingSave ? { ...day, content: pendingSave.content } : (localDay || day);
        });
        currentDays.forEach((day, dayDate) => {
          if (!allDays.some((loadedDay) => loadedDay.date === dayDate)) allDays.push(day);
        });
        allDays.sort((a, b) => (a.date < b.date ? 1 : -1));
        setDays(allDays);
        setHasMoreDays(false);
        setVisibleDayCount(allDays.length);
        setViewMode(nextMode);
      } catch (e) {
        toast.error("Failed to load all days.");
      } finally {
        if (spaceIdRef.current === spaceId) setLoading(false);
      }
      return;
    }
    if (nextMode === "rich") {
      setVisibleDayCount(1);
      setVisibleFutureDayCount(0);
      lastScrollTop.current = 0;
    }
    setViewMode(nextMode);
  };

  const loadPreviousDays = async () => {
    if (loadingOlderDays.current || !hasMoreDays || days.length === 0) return;
    const spaceId = spaceIdRef.current;
    const before = days[days.length - 1].date;
    loadingOlderDays.current = true;
    setLoadingPreviousDays(true);
    try {
      const { data } = await api.get(`/board`, {
        params: { date: today, space_id: spaceId, include_all_days: false, before },
      });
      if (spaceIdRef.current !== spaceId) return;
      setDays((current) => {
        const dates = new Set(current.map((day) => day.date));
        return [...current, ...data.days.filter((day) => !dates.has(day.date))]
          .sort((a, b) => (a.date < b.date ? 1 : -1));
      });
      setVisibleDayCount((current) => current + data.days.length);
      setHasMoreDays(Boolean(data.has_more_days));
    } catch (e) {
      toast.error("Failed to load previous days.");
    } finally {
      loadingOlderDays.current = false;
      setLoadingPreviousDays(false);
    }
  };

  const handleCanvasScroll = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scrollingDown = canvas.scrollTop > lastScrollTop.current;
    lastScrollTop.current = canvas.scrollTop;
    if (!scrollingDown || canvas.scrollTop + canvas.clientHeight < canvas.scrollHeight - 300) return;
    loadMoreVisualDays();
  };

  const loadMoreVisualDays = () => {
    if (viewMode === "file") return;
    const currentDayTotal = days.filter((day) => day.date <= today).length;
    if (visibleDayCount < currentDayTotal) {
      setVisibleDayCount(Math.min(visibleDayCount + 5, currentDayTotal));
    } else {
      loadPreviousDays();
    }
  };

  const handleCanvasWheel = (event) => {
    const canvas = canvasRef.current;
    if (event.deltaY > 0 && canvas && canvas.scrollHeight <= canvas.clientHeight) {
      loadMoreVisualDays();
    }
  };

  const createSpace = async (spaceConfig) => {
    try {
      const { data } = await api.post("/spaces", spaceConfig);
      setSpaces((previous) => [...previous, data]);
      await switchSpace(data.space_id);
      toast.success(`Created ${data.name}`);
      return data;
    } catch (e) {
      toast.error("Failed to create Space.");
      return false;
    }
  };

  const shareSpace = async (email, spaceId = activeSpaceId, role = "editor") => {
    try {
      const { data } = await api.post(`/spaces/${spaceId}/share`, { email, role });
      if (data.status === "invited") {
        toast.success(`Invitation sent to ${data.email}`);
      } else {
        toast.success(`Space shared with ${data.email}`);
      }
      await refreshSpaces();
      if (spaceId === activeSpaceId) await refreshSpaceMembers(spaceId);
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail));
      return false;
    }
  };

  const refreshSpaces = async () => {
    const { data } = await api.get("/spaces");
    setSpaces(data.spaces || []);
  };

  const refreshSpaceMembers = useCallback(async (spaceId = activeSpaceId) => {
    if (!spaceId) return;
    setSpaceManagementLoading(true);
    try {
      const { data } = await api.get(`/spaces/${spaceId}/members`);
      if (spaceIdRef.current === spaceId) {
        setSpaceMembers(data.members || []);
        setSpaceInvitations(data.invitations || []);
      }
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to load Space access.");
    } finally {
      setSpaceManagementLoading(false);
    }
  }, [activeSpaceId]);

  useEffect(() => {
    const activeSpace = spaces.find((space) => space.space_id === activeSpaceId);
    if (settingsOpen && ["owner", "manager"].includes(activeSpace?.role)) {
      refreshSpaceMembers(activeSpaceId);
    } else {
      setSpaceMembers([]);
      setSpaceInvitations([]);
    }
  }, [settingsOpen, activeSpaceId, spaces, refreshSpaceMembers]);

  const renameSpace = async (name) => {
    try {
      const { data } = await api.put(`/spaces/${activeSpaceId}`, { name });
      setSpaces((previous) => previous.map((space) => (
        space.space_id === activeSpaceId ? { ...space, name: data.name } : space
      )));
      toast.success("Space renamed.");
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to rename Space.");
      return false;
    }
  };

  const deleteSpace = async () => {
    try {
      await api.delete(`/spaces/${activeSpaceId}`);
      toast.success("Space deleted.");
      setSettingsOpen(false);
      await initializeSpaces();
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to delete Space.");
      return false;
    }
  };

  const updateMemberRole = async (memberId, role) => {
    try {
      await api.put(`/spaces/${activeSpaceId}/members/${memberId}`, { role });
      await refreshSpaceMembers(activeSpaceId);
      toast.success("Member permissions updated.");
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to update member permissions.");
      return false;
    }
  };

  const removeMember = async (memberId) => {
    try {
      await api.delete(`/spaces/${activeSpaceId}/members/${memberId}`);
      await refreshSpaceMembers(activeSpaceId);
      toast.success("Member removed from the Space.");
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to remove member.");
      return false;
    }
  };

  const cancelInvitation = async (email) => {
    try {
      await api.post(`/spaces/${activeSpaceId}/invitations/cancel`, { email });
      await refreshSpaceMembers(activeSpaceId);
      toast.success("Invitation cancelled.");
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to cancel invitation.");
      return false;
    }
  };

  const transferOwnership = async (memberId) => {
    try {
      await api.post(`/spaces/${activeSpaceId}/transfer-ownership`, { user_id: memberId });
      await refreshSpaces();
      await refreshSpaceMembers(activeSpaceId);
      toast.success("Space ownership transferred.");
      return true;
    } catch (e) {
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to transfer ownership.");
      return false;
    }
  };

  // Robust, per-date autosave: coalesce edits, retry once on failure, and
  // report an honest status instead of firing a toast on every transient error.
  const flushDate = async (key) => {
    const pendingSave = pending.current[key];
    if (!pendingSave) return;
    const { date, spaceId, content } = pendingSave;
    const config = { params: { space_id: spaceId } };
    setSaveStatus("saving");
    try {
      await api.put(`/days/${date}`, { content }, config);
    } catch (e) {
      try {
        await new Promise((r) => setTimeout(r, 1000));
        await api.put(
          `/days/${date}`,
          { content: pending.current[key]?.content ?? content },
          config,
        );
      } catch (e2) {
        setSaveStatus("error");
        return;
      }
    }
    // Only clear if no newer edit arrived while saving.
    if (pending.current[key]?.content === content) {
      delete pending.current[key];
      if (Object.keys(pending.current).length === 0) setSaveStatus((s) => (s === "error" ? "error" : "saved"));
    } else {
      flushDate(key);
    }
  };

  const scheduleSave = (date, content) => {
    const spaceId = spaceIdRef.current;
    if (!spaceId) return;
    const key = `${spaceId}:${date}`;
    pending.current[key] = { date, spaceId, content };
    clearTimeout(saveTimers.current[key]);
    saveTimers.current[key] = setTimeout(() => flushDate(key), AUTOSAVE_DEBOUNCE_MS);
  };

  const retrySaves = () => {
    setSaveStatus("saving");
    Object.keys(pending.current).forEach((key) => flushDate(key));
    if (Object.keys(pending.current).length === 0) setSaveStatus("saved");
  };

  // Quiet PUT with one retry for backlog / settings / day creation.
  const safePut = async (url, body) => {
    const spaceId = spaceIdRef.current;
    if (!spaceId) {
      setSaveStatus("error");
      return;
    }
    const config = { params: { space_id: spaceId } };
    setSaveStatus("saving");
    try {
      await api.put(url, body, config);
      setSaveStatus((s) => (Object.keys(pending.current).length ? s : "saved"));
    } catch (e) {
      try {
        await new Promise((r) => setTimeout(r, 1000));
        await api.put(url, body, config);
        setSaveStatus((s) => (Object.keys(pending.current).length ? s : "saved"));
      } catch (e2) {
        setSaveStatus("error");
      }
    }
  };

  const contentOf = (date) => days.find((d) => d.date === date)?.content || "";

  const updateDay = (date, content) => {
    setDays((prev) => {
      const exists = prev.some((d) => d.date === date);
      return exists
        ? prev.map((d) => (d.date === date ? { ...d, content } : d))
        : [...prev, { date, content }].sort((a, b) => (a.date < b.date ? 1 : -1));
    });
    scheduleSave(date, content);
  };

  const deleteDay = async (date) => {
    const spaceId = spaceIdRef.current;
    if (!spaceId) {
      toast.error("Unable to determine the active Space.");
      return false;
    }
    const key = `${spaceId}:${date}`;
    const pendingSave = pending.current[key];
    clearTimeout(saveTimers.current[key]);
    delete saveTimers.current[key];
    delete pending.current[key];
    setSaveStatus("saving");
    try {
      await api.delete(`/days/${date}`, { params: { space_id: spaceId } });
      setDays((prev) => prev.filter((day) => day.date !== date));
      if (date > today) {
        setVisibleFutureDayCount((current) => Math.max(0, current - 1));
      } else if (viewMode !== "file") {
        setVisibleDayCount((current) => Math.max(0, current - 1));
      }
      setSaveStatus((status) => (Object.keys(pending.current).length ? status : "saved"));
      toast.success("Day deleted.");
      return true;
    } catch (e) {
      if (pendingSave) scheduleSave(date, pendingSave.content);
      setSaveStatus("error");
      toast.error(formatApiError(e.response?.data?.detail) || "Failed to delete day.");
      return false;
    }
  };

  const saveBacklog = (items) => {
    setBacklog(items);
    safePut(`/backlog`, { items });
  };

  const addBacklog = (text, notes = "", sectionName = "") => {
    saveBacklog(appendBacklogTask(backlog, text, notes, sectionName));
    toast("Moved to backlog");
  };

  const addBacklogSection = (sectionName, sectionLines) => {
    let next = ensureBacklogSection(backlog, sectionName);
    parseBlocks(sectionLines).forEach((block) => {
      const taskIndex = block.lines.findIndex((line) => line.type === "task");
      if (taskIndex < 0) return;
      const task = block.lines[taskIndex];
      const notes = block.lines
        .filter((_, index) => index !== taskIndex)
        .map((line) => ({ ...line, indent: Math.max(0, (line.indent || 0) - (task.indent || 0)) }));
      next = appendBacklogTask(next, task.text, serializeLines(notes), sectionName, Boolean(task.done));
    });
    saveBacklog(next);
    toast("Moved section to backlog");
  };

  const moveBacklogToToday = (item, sectionName = "") => {
    const group = [];
    if (item.type === "section") {
      (item.items || []).forEach((sectionItem) => {
        group.push({ type: "task", text: sectionItem.text, indent: 0, done: Boolean(sectionItem.done) });
        parseContent(sectionItem.notes || "").forEach((line) => group.push({ ...line }));
      });
      appendToDaySection(today, item.text, group);
    } else {
      group.push({ type: "task", text: item.text, indent: 0, done: Boolean(item.done) });
      parseContent(item.notes || "").forEach((line) => group.push({ ...line }));
      if (sectionName) {
        appendToDaySection(today, sectionName, group);
      } else {
        const current = contentOf(today).trim();
        const groupText = serializeLines(group);
        updateDay(today, current ? `${current}\n${groupText}` : groupText);
      }
    }
    toast(item.type === "section" ? "Moved section to today" : "Moved to today");
  };

  const moveBacklogToDate = (item, sectionName, date) => {
    const group = [{ type: "task", text: item.text, indent: 0, done: Boolean(item.done) }];
    parseContent(item.notes || "").forEach((line) => group.push({ ...line }));
    if (sectionName) {
      appendToDaySection(date, sectionName, group);
    } else {
      const current = contentOf(date).trim();
      const groupText = serializeLines(group);
      updateDay(date, current ? `${current}\n${groupText}` : groupText);
    }

    const hasDate = days.some((day) => day.date === date);
    setVisibleFutureDayCount((current) => Math.max(
      current,
      days.filter((day) => day.date > today).length + (hasDate ? 0 : 1),
    ));
    requestAnimationFrame(() => canvasRef.current?.scrollTo({ top: 0, behavior: "smooth" }));
    toast(`Added to ${format(parseISO(date), "EEE, dd MMM")}`);
  };

  const appendToDaySection = (date, sectionName, group) => {
    const lines = parseContent(contentOf(date));
    const normalizedName = sectionName.trim().toLocaleLowerCase();
    let headingIndex = -1;
    lines.forEach((line, index) => {
      if (line.type === "heading" && line.text.trim().toLocaleLowerCase() === normalizedName) {
        headingIndex = index;
      }
    });

    if (headingIndex < 0) {
      if (lines.length > 0) lines.push({ type: "blank", text: "", indent: 0 });
      lines.push({ type: "heading", text: sectionName, indent: 0 }, ...group);
    } else {
      let sectionEnd = headingIndex + 1;
      while (sectionEnd < lines.length && lines[sectionEnd].type !== "heading") sectionEnd++;
      while (sectionEnd > headingIndex + 1 && lines[sectionEnd - 1].type === "blank") sectionEnd--;
      lines.splice(sectionEnd, 0, ...group);
    }
    updateDay(date, serializeLines(lines));
  };

  const saveSettings = (next) => {
    setSettings(next);
    safePut(`/settings`, next);
  };

  const addDay = (date) => {
    const exists = days.some((day) => day.date === date);
    if (!exists) {
      setDays((prev) => [...prev, { date, content: "" }].sort((x, y) => (x.date < y.date ? 1 : -1)));
      safePut(`/days/${date}`, { content: "" });
      toast("Day added");
    } else {
      toast("That day already exists");
    }

    if (date > today) {
      setVisibleFutureDayCount(days.filter((day) => day.date > today).length + (exists ? 0 : 1));
      requestAnimationFrame(() => canvasRef.current?.scrollTo({ top: 0, behavior: "smooth" }));
    } else if (viewMode !== "file") {
      setVisibleDayCount(days.filter((day) => day.date <= today).length + (exists ? 0 : 1));
    }
  };

  // Save the combined single-file editor: only PUT days whose content changed.
  const saveFileText = (parsedDays) => {
    parsedDays.forEach(({ date, content }) => {
      if (contentOf(date) !== content) updateDay(date, content);
    });
  };

  const blockGroupEnd = (blocks, pos) => {
    if (blocks[pos]?.lines[0]?.type !== "heading") return pos + 1;
    let end = pos + 1;
    while (end < blocks.length && blocks[end].lines[0]?.type !== "heading") end++;
    return end;
  };

  const backlogGroupEnd = (items, pos) => {
    if (items[pos]?.type !== "section") return pos + 1;
    let end = pos + 1;
    while (end < items.length && items[end].type !== "section") end++;
    return end;
  };

  const reorderBacklog = (fromPos, toPos) => {
    if (fromPos === toPos || !backlog[fromPos] || !backlog[toPos]) return;
    if (backlog[fromPos].type !== "section") {
      saveBacklog(arrayMove(backlog, fromPos, toPos));
      return;
    }

    const sourceEnd = backlogGroupEnd(backlog, fromPos);
    if (toPos >= fromPos && toPos < sourceEnd) return;
    const moving = backlog.slice(fromPos, sourceEnd);
    let targetStart = toPos;
    while (targetStart > 0 && backlog[targetStart].type !== "section") targetStart--;
    const insertionIndex = toPos > fromPos
      ? backlogGroupEnd(backlog, targetStart) - moving.length
      : targetStart;
    const remaining = backlog.filter((_, index) => index < fromPos || index >= sourceEnd);
    remaining.splice(insertionIndex, 0, ...moving);
    saveBacklog(remaining);
  };

  const moveGroupAcrossDays = (fromDate, fromPos, toDate, toPos) => {
    const srcBlocks = parseBlocks(parseContent(contentOf(fromDate)));
    if (!srcBlocks[fromPos]) return;
    const groupEnd = blockGroupEnd(srcBlocks, fromPos);
    const movingBlocks = srcBlocks.slice(fromPos, groupEnd);
    const groupLines = blocksToLines(movingBlocks);
    const remaining = srcBlocks.filter((_, i) => i < fromPos || i >= groupEnd);
    updateDay(fromDate, serializeLines(blocksToLines(remaining)));

    const dstBlocks = parseBlocks(parseContent(contentOf(toDate)));
    const at = toPos == null ? dstBlocks.length : Math.min(toPos, dstBlocks.length);
    dstBlocks.splice(at, 0, ...movingBlocks.map((block) => ({ ...block, start: 0 })));
    updateDay(toDate, serializeLines(blocksToLines(dstBlocks)));
    toast(movingBlocks[0].lines[0]?.type === "heading" ? "Moved section to another day" : "Moved to another day");
  };

  const onDragEnd = (event) => {
    const { active, over } = event;
    if (!over) return;
    const a = active.data.current;
    if (!a) return;
    if (a.type === "backlogItem") {
      const target = over.data.current;
      if (target?.type === "backlogItem") reorderBacklog(a.index, target.index);
      return;
    }
    if (a.type !== "block") return;

    // Dropped onto the backlog zone -> move the whole task group.
    if (String(over.id).startsWith("backlog:drop:") || over.data.current?.type === "backlogItem") {
      const blocks = parseBlocks(parseContent(contentOf(a.date)));
      if (!blocks[a.pos]) return;
      const end = blockGroupEnd(blocks, a.pos);
      const movingBlocks = blocks.slice(a.pos, end);
      const isSection = movingBlocks[0].lines[0]?.type === "heading";
      if (isSection) {
        const heading = movingBlocks[0].lines[0];
        let backlogItems = ensureBacklogSection(backlog, heading.text);
        movingBlocks.slice(1).forEach((block) => {
          const taskIndex = block.lines.findIndex((line) => line.type === "task");
          if (taskIndex < 0) return;
          const task = block.lines[taskIndex];
          const notes = block.lines
            .filter((_, index) => index !== taskIndex)
            .map((line) => ({ ...line, indent: Math.max(0, (line.indent || 0) - (task.indent || 0)) }));
          backlogItems = appendBacklogTask(backlogItems, task.text, serializeLines(notes), heading.text, Boolean(task.done));
        });
        updateDay(a.date, serializeLines(blocksToLines(blocks.filter((_, i) => i < a.pos || i >= end))));
        saveBacklog(backlogItems);
        toast("Moved section to backlog");
        return;
      }
      const block = blocks[a.pos];
      const taskLine = block.lines.find((l) => l.type === "task");
      if (!taskLine) { toast("Only tasks can go to the backlog"); return; }
      const rest = block.lines
        .filter((l) => l !== taskLine)
        .map((l) => ({ ...l, indent: Math.max(0, (l.indent || 0) - (taskLine.indent || 0)) }));
      const remaining = blocks.filter((_, i) => i !== a.pos);
      updateDay(a.date, serializeLines(blocksToLines(remaining)));
      addBacklog(taskLine.text, serializeLines(rest));
      return;
    }

    const o = over.data.current;
    // Dropped over a block.
    if (o && o.type === "block") {
      if (o.date === a.date) {
        if (a.pos !== o.pos) {
          const blocks = parseBlocks(parseContent(contentOf(a.date)));
          if (blocks[a.pos]?.lines[0]?.type === "heading") {
            const end = blockGroupEnd(blocks, a.pos);
            if (o.pos >= a.pos && o.pos < end) return;
            const moving = blocks.slice(a.pos, end);
            const remaining = blocks.filter((_, index) => index < a.pos || index >= end);
            let targetStart = o.pos;
            for (let index = o.pos; index >= 0; index--) {
              if (blocks[index].lines[0]?.type === "heading") {
                targetStart = index;
                break;
              }
            }
            const target = o.pos > a.pos
              ? blockGroupEnd(blocks, targetStart) - moving.length
              : targetStart;
            remaining.splice(target, 0, ...moving);
            updateDay(a.date, serializeLines(blocksToLines(remaining)));
          } else {
            const moved = arrayMove(blocks, a.pos, o.pos);
            updateDay(a.date, serializeLines(blocksToLines(moved)));
          }
        }
      } else {
        moveGroupAcrossDays(a.date, a.pos, o.date, o.pos);
      }
      return;
    }
    // Dropped onto a day drop-zone (e.g. empty day or gaps).
    if (o && o.type === "day" && o.date !== a.date) {
      moveGroupAcrossDays(a.date, a.pos, o.date, null);
    }
  };

  const handleLogout = async () => { flushAll(); await logout(); };

  const q = search.trim().toLowerCase();
  const futureDays = days.filter((day) => day.date > today);
  const currentAndPreviousDays = days.filter((day) => day.date <= today);
  const displayDays = viewMode === "file"
    ? days
    : [
      ...futureDays.slice(0, visibleFutureDayCount),
      ...currentAndPreviousDays.slice(0, visibleDayCount),
    ];
  const visibleDays = q ? displayDays.filter((d) => d.content.toLowerCase().includes(q) || d.date.includes(q)) : displayDays;

  return (
    <div className="min-h-screen flex flex-col bg-background relative z-10" aria-busy={loading}>
      {loading && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-background/80 pointer-events-none" aria-label="Loading Space">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" strokeWidth={1.5} />
        </div>
      )}
      <Header
        user={user}
        spaces={spaces}
        activeSpaceId={activeSpaceId}
        onSwitchSpace={switchSpace}
        onCreateSpace={createSpace}
        onShareSpace={shareSpace}
        onLogout={handleLogout}
        viewMode={viewMode}
        setViewMode={changeViewMode}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onAddDay={addDay}
        today={today}
        search={search}
        setSearch={setSearch}
        saveStatus={saveStatus}
        onRetrySave={retrySaves}
        onOpenBacklog={() => setBacklogSheetOpen(true)}
      />

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          <main
            ref={canvasRef}
            onScroll={handleCanvasScroll}
            onWheel={handleCanvasWheel}
            className="lg:col-span-8 xl:col-span-9 overflow-y-auto thin-scroll px-5 sm:px-10 lg:px-20 py-10 lg:py-14"
            data-testid="editor-canvas"
          >
            <div className="max-w-3xl">
              {viewMode === "file" ? (
                <FileEditor days={days} onSave={saveFileText} />
              ) : (
                <>
                  {!q && futureDays.length > 0 && (
                    <div className="mb-6 flex justify-end">
                      <button
                        type="button"
                        data-testid="toggle-future-days-btn"
                        onClick={() => setVisibleFutureDayCount(
                          visibleFutureDayCount ? 0 : futureDays.length,
                        )}
                        className="inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs font-mono text-muted-foreground hover:text-foreground"
                      >
                        {visibleFutureDayCount ? "Hide planned days" : `Show planned days (${futureDays.length})`}
                      </button>
                    </div>
                  )}
                  {visibleDays.length === 0 && (
                    <p className="font-mono text-sm text-muted-foreground">No days match “{search}”.</p>
                  )}
                  {visibleDays.map((day, idx) => (
                    <section
                      key={day.date}
                      className="group/day mb-14 animate-fade-up"
                      style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                      data-testid={`day-block-${day.date}`}
                    >
                      <DayHeader date={day.date} />
                      <DayEditor
                        date={day.date}
                        content={day.content}
                        viewMode={viewMode}
                        onChange={(c) => updateDay(day.date, c)}
                        onDeleteDay={deleteDay}
                        onMoveToBacklog={addBacklog}
                        onMoveSectionToBacklog={addBacklogSection}
                      />
                      {idx < visibleDays.length - 1 && <div className="h-px bg-border mt-14" />}
                    </section>
                  ))}
                  {!q && (visibleDayCount < currentAndPreviousDays.length || hasMoreDays) && (
                    <div className="flex justify-center pb-10">
                      <button
                        type="button"
                        data-testid="load-previous-days-btn"
                        onClick={loadMoreVisualDays}
                        disabled={loadingPreviousDays}
                        className="inline-flex min-h-11 items-center gap-2 border border-border px-4 py-2 text-sm font-mono text-muted-foreground hover:text-foreground disabled:cursor-wait disabled:opacity-60"
                      >
                        {loadingPreviousDays && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                        {loadingPreviousDays ? "Loading previous days…" : "Load previous days"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </main>

          <aside className="hidden lg:block lg:col-span-4 xl:col-span-3 border-s border-border bg-card/40 overflow-y-auto thin-scroll px-8 py-14">
            <BacklogPanel items={backlog} onChange={saveBacklog} onMoveToToday={moveBacklogToToday} onMoveToDate={moveBacklogToDate} today={today} panelId="desktop" />
          </aside>
        </div>

        <Sheet open={backlogSheetOpen} onOpenChange={setBacklogSheetOpen}>
          <SheetContent side={direction === "rtl" ? "left" : "right"} className="w-[88vw] sm:w-96 rounded-none px-6 py-10 bg-card">
            <BacklogPanel items={backlog} onChange={saveBacklog} onMoveToToday={moveBacklogToToday} onMoveToDate={moveBacklogToDate} today={today} panelId="mobile" />
          </SheetContent>
        </Sheet>
      </DndContext>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={saveSettings}
        direction={direction}
        onChangeDirection={onDirectionChange}
        space={spaces.find((space) => space.space_id === activeSpaceId)}
        currentUserId={user?.user_id}
        members={spaceMembers}
        invitations={spaceInvitations}
        managementLoading={spaceManagementLoading}
        onRefreshMembers={() => refreshSpaceMembers(activeSpaceId)}
        onRenameSpace={renameSpace}
        onDeleteSpace={deleteSpace}
        onShareSpace={(email, role) => shareSpace(email, activeSpaceId, role)}
        onChangeMemberRole={updateMemberRole}
        onRemoveMember={removeMember}
        onCancelInvitation={cancelInvitation}
        onTransferOwnership={transferOwnership}
      />
      <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
