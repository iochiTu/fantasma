import { EventEmitter } from "node:events";

/**
 * In-process notifications that a user's job changed. Payloads are ids only: each listener loads the
 * job itself, so URLs are signed for that listener's origin. With several API instances this becomes
 * Postgres LISTEN/NOTIFY or the job engine's events.
 */
const ANY = Symbol("any job");

export class JobEvents {
    private readonly emitter = new EventEmitter().setMaxListeners(0);

    publish(userId: string, jobId: string) {
        this.emitter.emit(userId, jobId);
        this.emitter.emit(ANY, jobId);
    }

    /** Every job change, whoever's job it is (the runner stops a render as soon as its job is canceled). */
    subscribeAll(listener: (jobId: string) => void): () => void {
        this.emitter.on(ANY, listener);
        return () => this.emitter.off(ANY, listener);
    }

    subscribe(userId: string, listener: (jobId: string) => void): () => void {
        this.emitter.on(userId, listener);
        return () => this.emitter.off(userId, listener);
    }
}
