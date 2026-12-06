import Pagination from "@rc-component/pagination";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Ellipsis } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { useTranslation } from "react-i18next";

export function ListPagination({ current, pageSize, total, onChange, showSizeChanger = true }: { current: number; pageSize: number; total: number; onChange: (page: number, size: number) => void; showSizeChanger?: boolean }) {
    const { t } = useTranslation(["workbench", "common"]);
    // The pagination library defaults to Chinese labels, so every one comes from our locales.
    const locale = {
        items_per_page: t("pagination.perPage"), jump_to: t("pagination.jumpTo"), jump_to_confirm: t("pagination.confirm"), page: t("pagination.page"),
        prev_page: t("pagination.previous"), next_page: t("pagination.next"), prev_5: t("pagination.back", { count: 5 }), next_5: t("pagination.forward", { count: 5 }),
        prev_3: t("pagination.back", { count: 3 }), next_3: t("pagination.forward", { count: 3 }), page_size: t("pagination.pageSize"),
    };
    return <Pagination prefixCls="list-pagination" locale={locale} current={current} pageSize={pageSize} total={total} onChange={onChange}
        prevIcon={<button type="button" tabIndex={-1} aria-label={locale.prev_page}><ChevronLeft /></button>}
        nextIcon={<button type="button" tabIndex={-1} aria-label={locale.next_page}><ChevronRight /></button>}
        jumpPrevIcon={<><Ellipsis /><ChevronsLeft /></>} jumpNextIcon={<><Ellipsis /><ChevronsRight /></>}
        showSizeChanger={showSizeChanger} pageSizeOptions={[10, 20, 50, 100]}
        sizeChangerRender={({ size, disabled, onSizeChange, options, "aria-label": label }) => <Select value={String(size)} disabled={disabled} onValueChange={(value) => onSizeChange(Number(value))}>
            <SelectTrigger aria-label={label} className="list-pagination-size h-8 min-w-20 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent side="top">{options.map((option) => <SelectItem key={option.value} value={String(option.value)}>{option.label}</SelectItem>)}</SelectContent>
        </Select>} />;
}
