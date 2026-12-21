// Internal evidence only: an exit of the exact ChildProcess that sent a turn
// RPC is necessary for detached recovery, but not proof its descendants stopped.
import { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export class AppServerExitWitness {
  constructor(reservations) {
    this.reservations = reservations;
    this.generations = new WeakMap();
    this.bindings = new Map();
  }
  bind(reservationId, threadId, proc) {
    if (!(proc instanceof ChildProcess) || !Number.isSafeInteger(proc.pid) || proc.pid <= 0 ||
        proc.exitCode !== null || proc.signalCode !== null || proc.killed || this.bindings.has(reservationId)) {
      throw Error('App Server process evidence unavailable');
    }
    let g = this.generations.get(proc);
    if (!g) {
      g = { id: randomUUID(), entries: new Map() };
      this.generations.set(proc, g);
      // AppServer.onExit also runs on initialization failure and spawn error;
      // only the actual ChildProcess exit event is an exit witness.
      proc.once('exit', () => {
        for (const [id, thread] of g.entries) {
          try { this.reservations.recordProcessExit(id, thread, g.id); }
          catch { /* Missing/stale evidence retains exclusion. Never release here. */ }
          this.bindings.delete(id);
        }
        g.entries.clear();
      });
    }
    // Persist generation before sending the turn RPC, without guessing a PID
    // from history or looking up a process after restart.
    this.reservations.bindProcessGeneration(reservationId, threadId, g.id,
      { bridge: process.pid, server: proc.pid });
    g.entries.set(reservationId, threadId);
    this.bindings.set(reservationId, g);
  }
  prune(keep) {
    for (const [id, g] of this.bindings) {
      if (!keep(id)) { g.entries.delete(id); this.bindings.delete(id); }
    }
  }
}
