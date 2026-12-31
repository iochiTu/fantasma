// Tells the user that a video is finished or needs them, also when no page of ours is open (apps/web/src/cloud/push.ts registers it for
// /push/ only, where no page lives, so that it never controls one). The API sends WebPushMessage: {title, body, path, tag}.
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("push", (event) => {
    let message;
    try { message = event.data?.json(); } catch { /* not ours */ }
    if (!message?.title) return;
    event.waitUntil(self.registration.showNotification(String(message.title), { body: String(message.body ?? ""), tag: String(message.tag ?? ""), icon: "/logo.svg", data: { path: message.path } }));
});
self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const page = new URL(typeof event.notification.data?.path === "string" ? event.notification.data.path : "/", self.location.origin);
    if (page.origin !== self.location.origin) return;
    event.waitUntil((async () => {
        const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const there = open.find((client) => new URL(client.url).pathname === page.pathname);
        return there ? there.focus() : self.clients.openWindow(page.href);
    })());
});
