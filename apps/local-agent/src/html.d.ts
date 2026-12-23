declare module "*.html" {
    const html: string;
    export default html;
}

declare module "*/speech.json" {
    const page: import("./speech").SpeechPage;
    export default page;
}
