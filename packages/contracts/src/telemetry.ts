/** Only technical frame locations leave the client. Never forward request URLs, account data, input or breadcrumbs. */
export function diagnosticEvent(event: {
    event_id?: string;
    exception?: { values?: { type?: string; stacktrace?: { frames?: { filename?: string; lineno?: number; colno?: number }[] } }[] };
}) {
    const values = event.exception?.values;
    if (!values?.length) return null;
    return {
        type: undefined, event_id: event.event_id,
        exception: { values: values.map(({ type, stacktrace }) => ({
            type: type && /^[\w.]+Error$/.test(type) ? type : "Error",
            value: "Application error",
            stacktrace: { frames: stacktrace?.frames?.map(({ filename, lineno, colno }) => ({
                filename: filename?.split(/[?#]/)[0].split(/[\\/]/).pop(), lineno, colno,
            })) ?? [] },
        })) },
    };
}
