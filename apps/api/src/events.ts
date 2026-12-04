import { EventEmitter } from "node:events";

/**
 * In-process notifications that a user's job changed. Payloads are ids only: each listener loads the
 * job itself, so URLs are signed for that listener's origin. With several API instances this becomes
 * Postgres LISTEN/NOTIFY or the job engine's events.
 */
export class JobEvents {
    private readonly emitter = new EventEmitter().setMaxListeners(0);

    publish(userId: string, jobId: string) {
        this.emitter.emit(userId, jobId);
    }

    subscribe(userId: string, listener: (jobId: string) => void): () => void {
        this.emitter.on(userId, listener);
        return () => this.emitter.off(userId, listener);
    }
}
