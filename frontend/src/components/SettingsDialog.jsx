import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const WEEKDAYS = [
  { v: 0, t: "Mon" }, { v: 1, t: "Tue" }, { v: 2, t: "Wed" }, { v: 3, t: "Thu" },
  { v: 4, t: "Fri" }, { v: 5, t: "Sat" }, { v: 6, t: "Sun" },
];

const INTERVALS = [
  { v: "daily", t: "Every day", d: "Carry unfinished tasks forward each allowed day." },
  { v: "weekly", t: "Weekly", d: "Accumulate for a week, then carry forward." },
  { v: "custom", t: "Custom", d: "Carry forward every N days." },
];

export default function SettingsDialog({
  open, onOpenChange, settings, onChange, space, currentUserId, members = [], invitations = [],
  managementLoading, onRefreshMembers, onRenameSpace, onDeleteSpace, onShareSpace,
  onChangeMemberRole, onRemoveMember, onCancelInvitation, onTransferOwnership,
  direction, onChangeDirection,
}) {
  const [activeTab, setActiveTab] = useState("carry");
  const [spaceName, setSpaceName] = useState(space?.name || "");
  const [shareEmail, setShareEmail] = useState("");
  const [shareRole, setShareRole] = useState("editor");
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState("");
  const set = (patch) => onChange({ ...settings, ...patch });
  const isOwner = space?.role === "owner";
  const isManager = space?.role === "manager";
  const canManageAccess = isOwner || isManager;
  const toggleDay = (v) => {
    const has = settings.carry_weekdays.includes(v);
    const next = has ? settings.carry_weekdays.filter((d) => d !== v) : [...settings.carry_weekdays, v].sort((a, b) => a - b);
    set({ carry_weekdays: next });
  };

  useEffect(() => setSpaceName(space?.name || ""), [space?.space_id, space?.name]);

  const submitRename = async (event) => {
    event.preventDefault();
    const name = spaceName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      if (await onRenameSpace(name)) setSpaceName(name);
    } finally {
      setBusy(false);
    }
  };

  const submitShare = async (event) => {
    event.preventDefault();
    const email = shareEmail.trim();
    if (!email || busy) return;
    setBusy(true);
    try {
      if (await onShareSpace(email, shareRole)) {
        setShareEmail("");
        setShareRole("editor");
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (deleteConfirmation.trim() !== space?.name) return;
    setBusy(true);
    try {
      if (await onDeleteSpace()) {
        setDeleteOpen(false);
        setDeleteConfirmation("");
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmTransfer = async () => {
    if (!transferTarget || busy) return;
    setBusy(true);
    try {
      if (await onTransferOwnership(transferTarget)) {
        setTransferOpen(false);
        setTransferTarget("");
      }
    } finally {
      setBusy(false);
    }
  };

  const ownerMember = members.find((member) => member.role === "owner");
  const transferCandidates = members.filter((member) => member.user_id !== currentUserId && ["editor", "manager"].includes(member.role));

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="rounded-none sm:max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="settings-dialog">
          <DialogHeader>
            <DialogTitle className="font-cabinet font-bold tracking-tight">Settings</DialogTitle>
            <DialogDescription>Configure task carry-over or manage this Space.</DialogDescription>
          </DialogHeader>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-2">
            <TabsList className="w-full grid grid-cols-3 rounded-none">
              <TabsTrigger value="carry" className="rounded-none">Carry-over</TabsTrigger>
              <TabsTrigger value="layout" className="rounded-none">Layout</TabsTrigger>
              <TabsTrigger value="space" className="rounded-none">Space</TabsTrigger>
            </TabsList>

            <TabsContent value="carry" className="space-y-7 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Auto carry-over</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">Move unfinished tasks forward automatically.</p>
                </div>
                <Switch
                  data-testid="rollover-enabled-switch"
                  checked={settings.rollover_enabled}
                  onCheckedChange={(v) => set({ rollover_enabled: v })}
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Carry over completed tasks</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">Include checked tasks when moving tasks to a new day.</p>
                </div>
                <Switch
                  data-testid="carry-completed-switch"
                  checked={settings.carry_completed}
                  onCheckedChange={(v) => set({ carry_completed: v })}
                />
              </div>

              <div className={settings.rollover_enabled ? "" : "opacity-40 pointer-events-none"}>
                <Label className="text-xs font-mono uppercase tracking-wide text-muted-foreground">Frequency</Label>
                <div className="mt-3 space-y-2">
                  {INTERVALS.map((opt) => (
                    <button
                      key={opt.v}
                      data-testid={`interval-${opt.v}`}
                      onClick={() => set({ interval_mode: opt.v })}
                      className={`w-full text-start border p-3.5 transition-colors ${settings.interval_mode === opt.v ? "border-foreground bg-accent" : "border-border hover:bg-accent/50"}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`h-3 w-3 rounded-full border ${settings.interval_mode === opt.v ? "bg-foreground border-foreground" : "border-muted-foreground"}`} />
                        <span className="font-mono text-sm">{opt.t}</span>
                        {opt.v === "custom" && settings.interval_mode === "custom" && (
                          <div className="ms-auto flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                            <Input
                              data-testid="interval-days-input"
                              type="number"
                              min={1}
                              value={settings.interval_days}
                              onChange={(e) => set({ interval_days: Math.max(1, parseInt(e.target.value || "1", 10)) })}
                              className="h-8 w-16 rounded-none font-mono text-sm"
                            />
                            <span className="text-xs text-muted-foreground">days</span>
                          </div>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 ps-5">{opt.d}</p>
                    </button>
                  ))}
                </div>

                <Label className="text-xs font-mono uppercase tracking-wide text-muted-foreground mt-6 block">Carry onto these days</Label>
                <p className="text-xs text-muted-foreground mt-0.5 mb-3">Tasks wait until the next selected day (e.g. skip weekends).</p>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((day) => {
                    const active = settings.carry_weekdays.includes(day.v);
                    return (
                      <button
                        key={day.v}
                        data-testid={`weekday-${day.v}`}
                        onClick={() => toggleDay(day.v)}
                        className={`h-9 w-12 border font-mono text-xs transition-colors ${active ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:bg-accent/50"}`}
                      >
                        {day.t}
                      </button>
                    );
                  })}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="layout" className="space-y-4 pt-3">
              <div>
                <Label className="text-sm font-medium">Reading direction</Label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Changes the layout direction across the app. It does not translate the interface.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { value: "ltr", label: "Left to right (LTR)" },
                  { value: "rtl", label: "Right to left (RTL)" },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`direction-${option.value}`}
                    aria-pressed={direction === option.value}
                    onClick={() => onChangeDirection(option.value)}
                    className={`border p-3 text-start text-sm transition-colors ${
                      direction === option.value
                        ? "border-foreground bg-accent"
                        : "border-border hover:bg-accent/50"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="space" className="space-y-6 pt-3">
              {!canManageAccess ? (
                <p className="text-sm text-muted-foreground">Only the owner or a manager can manage Space access.</p>
              ) : (
                <>
                  {isOwner && (
                    <section className="space-y-3">
                      <h3 className="text-sm font-semibold">Space details</h3>
                      <form onSubmit={submitRename} className="flex gap-2">
                        <Input
                          data-testid="rename-space-input"
                          maxLength={80}
                          value={spaceName}
                          onChange={(event) => setSpaceName(event.target.value)}
                          aria-label="Space name"
                        />
                        <Button type="submit" variant="outline" disabled={!spaceName.trim() || spaceName.trim() === space?.name || busy}>
                          Rename
                        </Button>
                      </form>
                    </section>
                  )}

                  <section className="space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold">People with access</h3>
                      <p className="text-xs text-muted-foreground mt-1">Editors can work on tasks. Managers can also share the Space and manage editors.</p>
                    </div>
                    {managementLoading ? (
                      <p className="text-sm text-muted-foreground">Loading access…</p>
                    ) : (
                      <div className="divide-y border-y">
                        {members.map((member) => {
                          const isSelf = member.user_id === currentUserId;
                          const canRemove = !isSelf && (isOwner || (isManager && member.role === "editor"));
                          return (
                            <div key={member.user_id} className="flex items-center gap-3 py-3">
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm">{member.name || member.email || member.user_id}{isSelf ? " (you)" : ""}</p>
                                {member.name && <p className="truncate text-xs text-muted-foreground">{member.email}</p>}
                              </div>
                              {isOwner && !isSelf && member.role !== "owner" ? (
                                <select
                                  aria-label={`Role for ${member.email || member.user_id}`}
                                  value={member.role}
                                  onChange={(event) => onChangeMemberRole(member.user_id, event.target.value)}
                                  className="h-9 border border-input bg-background px-2 text-sm"
                                >
                                  <option value="editor">Editor</option>
                                  <option value="manager">Manager</option>
                                </select>
                              ) : (
                                <span className="text-xs capitalize text-muted-foreground">{member.role}</span>
                              )}
                              {canRemove && (
                                <Button variant="outline" size="sm" onClick={() => onRemoveMember(member.user_id)}>
                                  Remove
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section className="space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold">Share this Space</h3>
                      <p className="text-xs text-muted-foreground mt-1">Invite by email and choose their access role.</p>
                    </div>
                    <form onSubmit={submitShare} className="flex gap-2">
                      <Input
                        data-testid="settings-share-email-input"
                        type="email"
                        value={shareEmail}
                        onChange={(event) => setShareEmail(event.target.value)}
                        placeholder="person@example.com"
                        required
                      />
                      {isOwner && (
                        <select
                          aria-label="Role for new Space member"
                          value={shareRole}
                          onChange={(event) => setShareRole(event.target.value)}
                          className="h-10 border border-input bg-background px-2 text-sm"
                        >
                          <option value="editor">Editor</option>
                          <option value="manager">Manager</option>
                        </select>
                      )}
                      <Button type="submit" disabled={!shareEmail.trim() || busy}>Share</Button>
                    </form>
                  </section>

                  {invitations.length > 0 && (
                    <section className="space-y-3">
                      <h3 className="text-sm font-semibold">Pending invitations</h3>
                      <div className="divide-y border-y">
                        {invitations.map((invitation) => (
                          <div key={invitation.email} className="flex items-center gap-3 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm">{invitation.email}</p>
                              <p className="text-xs text-muted-foreground">Invited as {invitation.role || "editor"}</p>
                            </div>
                            {(isOwner || invitation.invited_by === currentUserId) && (
                              <Button variant="outline" size="sm" onClick={() => onCancelInvitation(invitation.email)}>
                                Cancel
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {isOwner && !space?.is_default && (
                    <section className="space-y-3 border-t pt-5">
                      <h3 className="text-sm font-semibold">Ownership</h3>
                      <p className="text-xs text-muted-foreground">
                        Current owner: {ownerMember?.name || ownerMember?.email || "You"}. Transferring ownership makes you a Manager.
                      </p>
                      <Button
                        variant="outline"
                        disabled={!transferCandidates.length}
                        onClick={() => setTransferOpen(true)}
                      >
                        Transfer ownership
                      </Button>
                    </section>
                  )}

                  {isOwner && !space?.is_default && (
                    <section className="space-y-3 border-t border-destructive/30 pt-5">
                      <h3 className="text-sm font-semibold text-destructive">Delete Space</h3>
                      <p className="text-xs text-muted-foreground">Permanently deletes this Space, its days, backlog, and invitations.</p>
                      <Button variant="destructive" onClick={() => setDeleteOpen(true)}>Delete Space</Button>
                    </section>
                  )}
                  <Button variant="ghost" size="sm" onClick={onRefreshMembers}>Refresh access list</Button>
                </>
              )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{space?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes all days, the backlog, members, and pending invitations. Type the Space name to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            data-testid="delete-space-confirm-input"
            value={deleteConfirmation}
            onChange={(event) => setDeleteConfirmation(event.target.value)}
            placeholder={space?.name}
            aria-label="Type the Space name to confirm deletion"
          />
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteConfirmation("")}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                confirmDelete();
              }}
              disabled={deleteConfirmation.trim() !== space?.name || busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={transferOpen} onOpenChange={setTransferOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Transfer Space ownership?</AlertDialogTitle>
            <AlertDialogDescription>
              The selected member becomes the owner. You will become a Manager and can still share and manage editors.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <select
            aria-label="Select new Space owner"
            value={transferTarget}
            onChange={(event) => setTransferTarget(event.target.value)}
            className="h-10 border border-input bg-background px-3 text-sm"
          >
            <option value="">Choose a member</option>
            {transferCandidates.map((member) => (
              <option key={member.user_id} value={member.user_id}>{member.name || member.email || member.user_id}</option>
            ))}
          </select>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                confirmTransfer();
              }}
              disabled={!transferTarget || busy}
            >
              Transfer ownership
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
