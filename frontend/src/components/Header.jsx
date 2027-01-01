import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import {
  CheckSquare, Sun, Moon, Settings, LogOut, Search, X, PanelRight, ListChecks, CalendarPlus, RefreshCw,
  FileText, HelpCircle, Github, Check, Loader2, AlertCircle, Plus, MailPlus, UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const WEEKDAYS = [
  { value: 0, label: "Mon" }, { value: 1, label: "Tue" }, { value: 2, label: "Wed" },
  { value: 3, label: "Thu" }, { value: 4, label: "Fri" }, { value: 5, label: "Sat" },
  { value: 6, label: "Sun" },
];

export default function Header({
  user, onLogout, viewMode, setViewMode, onOpenSettings, onOpenHelp, onAddDay, today,
  search, setSearch, saveStatus, onRetrySave, onOpenBacklog,
  spaces = [], activeSpaceId, onSwitchSpace, onCreateSpace,
  onShareSpace,
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(Boolean(search));
  const searchInputRef = useRef(null);
  const [dayPickerOpen, setDayPickerOpen] = useState(false);
  const [mobileDayPickerOpen, setMobileDayPickerOpen] = useState(false);
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceTemplate, setSpaceTemplate] = useState("task_management");
  const [carryWeekdays, setCarryWeekdays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [carryCompleted, setCarryCompleted] = useState(false);
  const [createStep, setCreateStep] = useState("setup");
  const [createdSpace, setCreatedSpace] = useState(null);
  const [wantsToShare, setWantsToShare] = useState(null);
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [shareSpaceOpen, setShareSpaceOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState("");
  const [sharingSpace, setSharingSpace] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (search) setSearchOpen(true);
  }, [search]);
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  const isDark = resolvedTheme === "dark";
  const activeSpace = spaces.find((space) => space.space_id === activeSpaceId);

  const submitSpace = async (event) => {
    event.preventDefault();
    const name = spaceName.trim();
    if (!name || creatingSpace) return;
    setCreatingSpace(true);
    try {
      const created = await onCreateSpace({
        name,
        template: spaceTemplate,
        carry_weekdays: carryWeekdays,
        carry_completed: spaceTemplate === "shopping_list" && carryCompleted,
      });
      if (!created || created === false) return;
      setSpaceName("");
      if (["shopping_list", "project_management"].includes(spaceTemplate)) {
        setCreatedSpace(created);
        setCreateStep("share");
        setWantsToShare(null);
      } else {
        setCreateSpaceOpen(false);
      }
    } finally {
      setCreatingSpace(false);
    }
  };

  const submitShare = async (event) => {
    event.preventDefault();
    const email = shareEmail.trim();
    if (!email || sharingSpace) return;
    setSharingSpace(true);
    try {
      const shared = await onShareSpace(email, createdSpace?.space_id);
      if (shared === false) return;
      setShareEmail("");
      setShareSpaceOpen(false);
      setCreateSpaceOpen(false);
    } finally {
      setSharingSpace(false);
    }
  };

  const toggleCarryWeekday = (day) => {
    setCarryWeekdays((current) => {
      if (current.includes(day)) {
        return current.length > 1 ? current.filter((value) => value !== day) : current;
      }
      return [...current, day].sort((a, b) => a - b);
    });
  };

  const setCreateDialogOpen = (open) => {
    setCreateSpaceOpen(open);
    if (open) {
      setCreateStep("setup");
      setCreatedSpace(null);
      setWantsToShare(null);
      setSpaceName("");
      setSpaceTemplate("task_management");
      setCarryWeekdays([0, 1, 2, 3, 4, 5, 6]);
      setCarryCompleted(false);
    }
  };

  return (
    <header className="ios-standalone-header sticky top-0 z-50 box-content h-16 pt-[env(safe-area-inset-top)] bg-background border-b border-border flex items-center px-2 sm:px-6 gap-2 sm:gap-3">
      <div className="flex items-center gap-2 flex-shrink-0">
        <CheckSquare className="h-5 w-5" strokeWidth={1.5} />
        <span className="font-cabinet font-extrabold text-lg tracking-tight hidden sm:inline">Plain Todo</span>
      </div>

      {searchOpen ? (
        <div className="flex-1 min-w-0 max-w-md mx-auto relative flex items-center">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <input
            ref={searchInputRef}
            data-testid="search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearch("");
                setSearchOpen(false);
              }
            }}
            placeholder="Search all days…"
            className="w-full h-9 pl-9 pr-9 bg-secondary border border-transparent focus:border-border focus:outline-none text-sm font-mono rounded-none transition-colors"
          />
          <button
            type="button"
            data-testid="close-search-btn"
            onClick={() => {
              setSearch("");
              setSearchOpen(false);
            }}
            className="absolute right-2 inline-flex h-6 w-6 items-center justify-center text-muted-foreground hover:text-foreground"
            aria-label="Close search"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          data-testid="open-search-btn"
          onClick={() => setSearchOpen(true)}
          className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
          aria-label="Open search"
          title="Search"
        >
          <Search className="h-4 w-4" strokeWidth={1.5} />
        </button>
      )}

      <div className="flex items-center gap-1 flex-shrink-0">
        <Select value={activeSpaceId || ""} onValueChange={onSwitchSpace}>
          <SelectTrigger data-testid="space-switcher" className="h-9 w-[138px] sm:w-60 rounded-none text-xs">
            <SelectValue placeholder="Choose Space">
              <span className={`flex items-center ${activeSpace?.shared ? "gap-1.5" : "gap-0"} truncate`}>
                <span className={`flex h-4 shrink-0 items-center justify-center ${activeSpace?.shared ? "w-4" : "w-0"}`}>
                  {activeSpace?.shared && (
                    <UsersRound className="h-3.5 w-3.5 text-muted-foreground" aria-label="Shared Space" />
                  )}
                </span>
                <span className="truncate">{activeSpace?.name || "Choose Space"}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent align="end" className="w-[138px] sm:w-60">
            {spaces.map((space) => (
              <SelectItem
                key={space.space_id}
                value={space.space_id}
                hideIndicator
                className="data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground"
              >
                <span className="flex items-center gap-2">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {space.shared && (
                      <UsersRound className="h-4 w-4 text-muted-foreground" aria-label="Shared Space" />
                    )}
                  </span>
                  <span>{space.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          data-testid="create-space-btn"
          onClick={() => setCreateDialogOpen(true)}
          variant="ghost"
          size="icon"
          className="hidden md:flex rounded-none"
          title="Create a Space"
        >
          <Plus className="h-4 w-4" strokeWidth={1.5} />
        </Button>
        {["owner", "manager"].includes(activeSpace?.role) && (
          <Button
            data-testid="share-space-btn"
            onClick={() => setShareSpaceOpen(true)}
            variant="ghost"
            size="icon"
            className="hidden md:flex rounded-none"
            title="Share this Space"
          >
            <MailPlus className="h-4 w-4" strokeWidth={1.5} />
          </Button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-1 flex-shrink-0">
        {/* View toggle */}
        <div className="hidden md:flex items-center border border-border">
          <button
            data-testid="view-rich-btn"
            onClick={() => setViewMode("rich")}
            title="Rich view"
            className={`h-9 px-2.5 flex items-center transition-colors ${viewMode === "rich" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
          >
            <ListChecks className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <button
            data-testid="view-file-btn"
            onClick={() => setViewMode("file")}
            title="Single-file view (all days)"
            className={`h-9 px-2.5 flex items-center transition-colors ${viewMode === "file" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
          >
            <FileText className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div data-testid="save-status" className="hidden md:flex items-center gap-1.5 px-2 min-w-[92px] justify-center">
          {saveStatus === "saving" && (
            <><Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" strokeWidth={1.5} /><span className="text-xs font-mono text-muted-foreground">Saving…</span></>
          )}
          {saveStatus === "saved" && (
            <><Check className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} /><span className="text-xs font-mono text-muted-foreground">Saved</span></>
          )}
          {saveStatus === "error" && (
            <button data-testid="save-retry-btn" onClick={onRetrySave} className="flex items-center gap-1.5 text-destructive" title="Retry saving">
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.5} /><span className="text-xs font-mono">Retry</span>
            </button>
          )}
        </div>

        <Popover open={dayPickerOpen} onOpenChange={setDayPickerOpen}>
          <PopoverTrigger asChild>
            <Button data-testid="add-day-btn" variant="ghost" size="icon" className="hidden md:flex rounded-none" title="Add a day">
              <CalendarPlus className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-0 rounded-none" data-testid="add-day-popover">
            <Calendar
              mode="single"
              onSelect={(d) => {
                if (d) {
                  onAddDay(toDateStr(d));
                  setDayPickerOpen(false);
                }
              }}
              initialFocus
            />
          </PopoverContent>
        </Popover>

        <Dialog open={mobileDayPickerOpen} onOpenChange={setMobileDayPickerOpen}>
          <DialogContent className="w-auto max-w-[calc(100vw-2rem)] rounded-none p-0">
            <DialogHeader className="px-4 pt-4">
              <DialogTitle>Add a day</DialogTitle>
              <DialogDescription>Choose any date to add or open a day.</DialogDescription>
            </DialogHeader>
            <Calendar
              mode="single"
              onSelect={(date) => {
                if (date) {
                  onAddDay(toDateStr(date));
                  setMobileDayPickerOpen(false);
                }
              }}
              initialFocus
            />
          </DialogContent>
        </Dialog>

        <Button
          data-testid="theme-toggle"
          onClick={() => setTheme(isDark ? "light" : "dark")}
          variant="ghost" size="icon" className="hidden md:flex rounded-none"
        >
          {mounted && isDark ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
        </Button>

        <Button data-testid="help-btn" onClick={onOpenHelp} variant="ghost" size="icon" className="hidden md:flex rounded-none" title="Quick guide & shortcuts">
          <HelpCircle className="h-4 w-4" strokeWidth={1.5} />
        </Button>

        <Button
          data-testid="reload-btn"
          onClick={() => window.location.reload()}
          variant="ghost"
          size="icon"
          className="hidden md:flex rounded-none"
          title="Reload app"
          aria-label="Reload app"
        >
          <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
        </Button>
        <Button data-testid="backlog-toggle-btn" onClick={onOpenBacklog} variant="ghost" size="icon" className="rounded-none lg:hidden">
          <PanelRight className="h-4 w-4" strokeWidth={1.5} />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button data-testid="user-menu-btn" className="h-9 w-9 flex items-center justify-center bg-foreground text-background font-mono text-sm">
              {(user?.name || user?.email || "?").slice(0, 1).toUpperCase()}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="rounded-none w-56">
            <DropdownMenuLabel className="font-mono text-xs truncate">{user?.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="mobile-create-space-btn" onSelect={() => setCreateDialogOpen(true)} className="md:hidden rounded-none cursor-pointer">
              <Plus className="h-4 w-4 mr-2" strokeWidth={1.5} /> Create a Space
            </DropdownMenuItem>
            {["owner", "manager"].includes(activeSpace?.role) && (
              <DropdownMenuItem data-testid="mobile-share-space-btn" onSelect={() => setShareSpaceOpen(true)} className="md:hidden rounded-none cursor-pointer">
                <MailPlus className="h-4 w-4 mr-2" strokeWidth={1.5} /> Share this Space
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator className="md:hidden" />
            <DropdownMenuItem data-testid="mobile-view-rich-btn" onSelect={() => setViewMode("rich")} className="md:hidden rounded-none cursor-pointer">
              <ListChecks className="h-4 w-4 mr-2" strokeWidth={1.5} /> Rich view
              {viewMode === "rich" && <Check className="ml-auto h-4 w-4" strokeWidth={1.5} />}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="mobile-view-file-btn" onSelect={() => setViewMode("file")} className="md:hidden rounded-none cursor-pointer">
              <FileText className="h-4 w-4 mr-2" strokeWidth={1.5} /> Single-file view
              {viewMode === "file" && <Check className="ml-auto h-4 w-4" strokeWidth={1.5} />}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="mobile-add-day-btn" onSelect={() => setMobileDayPickerOpen(true)} className="md:hidden rounded-none cursor-pointer">
              <CalendarPlus className="h-4 w-4 mr-2" strokeWidth={1.5} /> Add a day
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="mobile-theme-toggle" onSelect={() => setTheme(isDark ? "light" : "dark")} className="md:hidden rounded-none cursor-pointer">
              {isDark ? <Sun className="h-4 w-4 mr-2" strokeWidth={1.5} /> : <Moon className="h-4 w-4 mr-2" strokeWidth={1.5} />}
              Switch to {isDark ? "light" : "dark"} mode
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="mobile-help-btn" onSelect={onOpenHelp} className="md:hidden rounded-none cursor-pointer">
              <HelpCircle className="h-4 w-4 mr-2" strokeWidth={1.5} /> Quick guide & shortcuts
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="mobile-reload-btn" onSelect={() => window.location.reload()} className="md:hidden rounded-none cursor-pointer">
              <RefreshCw className="h-4 w-4 mr-2" strokeWidth={1.5} /> Reload app
            </DropdownMenuItem>
            <DropdownMenuSeparator className="md:hidden" />
            <DropdownMenuItem data-testid="settings-btn" onClick={onOpenSettings} className="rounded-none cursor-pointer">
              <Settings className="h-4 w-4 mr-2" strokeWidth={1.5} /> Settings
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="rounded-none cursor-pointer">
              <a href="https://github.com/neo2100/plain-todo/" target="_blank" rel="noreferrer" data-testid="menu-github-link">
                <Github className="h-4 w-4 mr-2" strokeWidth={1.5} /> GitHub repo
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="logout-btn" onClick={onLogout} className="rounded-none cursor-pointer">
              <LogOut className="h-4 w-4 mr-2" strokeWidth={1.5} /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Dialog open={createSpaceOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="rounded-none">
          <DialogHeader>
            <DialogTitle>{createStep === "setup" ? "Create a Space" : "Share your Space?"}</DialogTitle>
            <DialogDescription>
              {createStep === "setup"
                ? "Choose a starting point and configure how tasks carry over. All of these choices can be changed later in Settings."
                : `Your Space “${createdSpace?.name}” is ready. Would you like to share it with others?`}
            </DialogDescription>
          </DialogHeader>
          {createStep === "setup" ? (
            <form onSubmit={submitSpace} className="space-y-5">
              <Input
                data-testid="space-name-input"
                autoFocus
                maxLength={80}
                value={spaceName}
                onChange={(event) => setSpaceName(event.target.value)}
                placeholder="Space name"
                required
              />
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium mb-2">Start with</legend>
                {[
                  { value: "task_management", title: "Simple task management", description: "Carry unfinished tasks onto selected days." },
                  { value: "shopping_list", title: "Shopping list", description: "Choose whether completed items carry over too." },
                  { value: "project_management", title: "Project management", description: "Track project tasks and choose carry-over days." },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`space-template-${option.value}`}
                    onClick={() => setSpaceTemplate(option.value)}
                    className={`w-full border p-3 text-left ${spaceTemplate === option.value ? "border-foreground bg-accent" : "border-border hover:bg-accent/50"}`}
                  >
                    <span className="block text-sm font-medium">{option.title}</span>
                    <span className="block mt-1 text-xs text-muted-foreground">{option.description}</span>
                  </button>
                ))}
              </fieldset>
              {spaceTemplate !== "shopping_list" ? (
                <div>
                  <Label className="text-sm font-medium">Carry over on</Label>
                  <p className="text-xs text-muted-foreground mt-1 mb-3">Select at least one day.</p>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAYS.map((day) => (
                      <button
                        key={day.value}
                        type="button"
                        data-testid={`create-weekday-${day.value}`}
                        aria-pressed={carryWeekdays.includes(day.value)}
                        onClick={() => toggleCarryWeekday(day.value)}
                        className={`h-9 w-12 border font-mono text-xs ${carryWeekdays.includes(day.value) ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:bg-accent/50"}`}
                      >
                        {day.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <Label className="text-sm font-medium">Carry over completed items</Label>
                    <p className="text-xs text-muted-foreground mt-1">Keep checked items on the next day.</p>
                  </div>
                  <Switch
                    data-testid="create-carry-completed-switch"
                    checked={carryCompleted}
                    onCheckedChange={setCarryCompleted}
                  />
                </div>
              )}
              <DialogFooter>
                <Button type="submit" disabled={!spaceName.trim() || creatingSpace}>
                  {creatingSpace ? "Creating…" : "Create Space"}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="space-y-4">
              {wantsToShare === null && (
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setCreateSpaceOpen(false)}>Not now</Button>
                  {createdSpace?.role === "owner" && (
                    <Button onClick={() => setWantsToShare(true)}>Yes, share</Button>
                  )}
                </div>
              )}
              {wantsToShare && (
                <form onSubmit={submitShare} className="space-y-4">
                  <Input
                    data-testid="share-space-email-input"
                    autoFocus
                    type="email"
                    value={shareEmail}
                    onChange={(event) => setShareEmail(event.target.value)}
                    placeholder="person@example.com"
                    required
                  />
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setWantsToShare(null)}>Back</Button>
                    <Button type="submit" disabled={!shareEmail.trim() || sharingSpace}>
                      {sharingSpace ? "Sharing…" : "Share Space"}
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={shareSpaceOpen} onOpenChange={setShareSpaceOpen}>
        <DialogContent className="rounded-none">
          <DialogHeader>
            <DialogTitle>Share {activeSpace?.name}</DialogTitle>
            <DialogDescription>
              Enter their email. Existing users get access immediately; others receive an invitation to join.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitShare} className="space-y-4">
            <Input
              data-testid="share-space-email-input"
              autoFocus
              type="email"
              value={shareEmail}
              onChange={(event) => setShareEmail(event.target.value)}
              placeholder="person@example.com"
              required
            />
            <DialogFooter>
              <Button type="submit" disabled={!shareEmail.trim() || sharingSpace}>
                {sharingSpace ? "Sharing…" : "Share Space"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
}
