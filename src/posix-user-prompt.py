"""Explicit local Tk consent dialog. No network, subprocess, or model calls."""
import json
import sys

LABELS = {
    "panel-history": ("Show history", "Review the requested history and catalog disclosure.", "view-history"),
    "panel-prepare": ("Enable hybrid", "Review the conversation, profile and any excerpts for Codex.", "prepare-history"),
    "panel-cancel-history": ("Clear pending", "Cancel this pending setup only.", "cancel-history"),
    "command": ("Approve once", "Review the complete command. Approve only this execution, not a session grant.", "accept"),
    "question": ("Submit my answers", "Enter a JSON object mapping each question ID to your own answer string.", None),
    "recovery": ("Writers stopped - release", "Release only after personally verifying all descendant and external writers have stopped. This does not stop any process.", "release"),
    "panel-access": ("Show conversations", "Allow disclosure of observed conversations and paths. The host or model may see this data.", "view"),
    "panel-mode": ("Change this mode", "Confirm the exact conversation and requested mode. Disabling does not stop existing work.", "change-mode"),
    "panel-models": ("Show model options", "Read available Codex models and reasoning efforts. No task is started.", "view-models"),
    "panel-model-preference": ("Save exact model and effort", "Confirm these exact settings for future work only. No task is started.", "change-model-preference"),
    "panel-thread-status": ("View thread status", "Read advisory stored status only. No resume, interruption or release.", "view-thread-status"),
    "governance-opt-in": ("Change governance only", "Change optional task governance for this exact conversation only. No execution approval, start or stop.", "change-governance"),
    "governance-list": ("Show task summaries", "View bounded summaries of this project. Data may be visible to the model or host logs.", "view-tasks"),
    "governance-detail": ("Show current task detail", "View the exact current task brief and selected conversation checkpoint. Data may be visible to the model or host logs.", "view-task-detail"),
    "governance-plan": ("Register plan only", "Register this exact planned scope. No association, approval, execution or acceptance.", "register-task"),
    "governance-revise": ("Revise scope only", "Review both scopes. This revises an undispatched task only, supersedes prior approval, and does not start work.", "revise-task-scope"),
    "governance-link": ("Associate this task", "Associate this exact task and conversation. Notes are declarations, not verified execution evidence. No thread transfer or execution approval.", "link-task"),
    "governance-approve-task": ("Approve exact task scope", "Approve this exact task scope and association only. No task is started, no command is approved, and no results are accepted.", "approve-task-scope"),
    "governance-orphan-cancel": ("Writers stopped - cancel intent", "Cancel this orphan intent only after personally verifying all descendant and external writers stopped. No process is stopped, no terminal result is inferred.", "cancel-orphan"),
    "governance-archive": ("Archive existing outcome", "Archive the exact settled task with its existing outcome. No acceptance or change to host conversations.", "archive-task"),
    "governance-accept-task": ("I verified all checks - accept task", "Personally verify all required checks and the displayed evaluation. Terminal completion alone is not acceptance.", "accept-task-result"),
}


def main():
    data = sys.stdin.buffer.read(65537)
    if len(data) > 65536:
        return 1
    prompt = json.loads(data.decode("utf-8"))
    if not isinstance(prompt, dict) or set(prompt) != {"kind", "display"}:
        return 1
    kind, display = prompt["kind"], prompt["display"]
    if not isinstance(kind, str) or kind not in LABELS or not isinstance(display, str) or not display:
        return 1
    label, explanation, decision = LABELS[kind]
    # Missing Tk or no usable display fails closed before any response.
    import tkinter as tk
    from tkinter import scrolledtext
    root = tk.Tk()
    root.title("AGY Codex - explicit local user confirmation")
    root.geometry("850x680")
    root.minsize(480, 360)
    root.columnconfigure(0, weight=1)
    root.rowconfigure(1, weight=1)
    tk.Label(root, text=explanation, wraplength=750, justify="left").grid(row=0, column=0, sticky="ew", padx=12, pady=8)
    details = scrolledtext.ScrolledText(root, wrap="word")
    details.insert("1.0", display)
    details.configure(state="disabled")
    details.grid(row=1, column=0, sticky="nsew", padx=12, pady=8)
    answers = None
    if kind == "question":
        answers = scrolledtext.ScrolledText(root, height=4, wrap="word")
        answers.grid(row=2, column=0, sticky="ew", padx=12, pady=8)
    error = tk.Label(root, text="", fg="red")
    error.grid(row=3, column=0, sticky="ew")
    buttons = tk.Frame(root)
    buttons.grid(row=4, column=0, sticky="e", padx=12, pady=8)
    response = []

    def approve():
        if answers is None:
            result = {"decision": decision}
        else:
            try:
                result = json.loads(answers.get("1.0", "end-1c"))
                if not isinstance(result, dict) or not all(isinstance(v, str) for v in result.values()):
                    raise ValueError()
                if len(json.dumps(result).encode("utf-8")) > 60000:
                    raise ValueError()
            except (ValueError, TypeError):
                error.configure(text="Enter a JSON object with string answers.")
                return
        response.append(result)
        root.destroy()

    cancel = tk.Button(buttons, text="Cancel", command=root.destroy)
    cancel.pack(side="left", padx=6)
    tk.Button(buttons, text=label, command=approve).pack(side="left", padx=6)
    root.protocol("WM_DELETE_WINDOW", root.destroy)
    root.bind("<Escape>", lambda event: root.destroy())
    cancel.focus_set()
    timed_out = []
    def expire():
        timed_out.append(True)
        root.destroy()
    root.after(35000, expire)
    root.mainloop()
    if len(response) != 1:
        return 4 if timed_out else 2
    sys.stdout.write(json.dumps(response[0], ensure_ascii=True))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Do not expose prompt contents, stack traces or an apparent approval.
        sys.exit(1)
