import { t } from "@workbench/lib/i18n";

export type ChannelSponsor = {
    id: string;
    name: string;
    description: string;
    baseUrl: string;
    website: string;
    logo: string;
};

type SponsorId = "kunrouai" | "apimart" | "atlascloud" | "metaso" | "88api" | "infistar" | "compshare" | "packycode" | "klong" | "heyroute";

/** Sponsor names and descriptions follow the current language when shown. */
function sponsor(id: SponsorId, rest: Pick<ChannelSponsor, "baseUrl" | "website" | "logo">): ChannelSponsor {
    return Object.defineProperties({ id, ...rest } as ChannelSponsor, {
        name: { get: () => t(`workbench:channelSponsors.${id}.name`), enumerable: true },
        description: { get: () => t(`workbench:channelSponsors.${id}.description`), enumerable: true },
    });
}

export const channelSponsors: ChannelSponsor[] = [
    sponsor("kunrouai", { baseUrl: "https://api.kunrouai.com", website: "https://kunrouai.com/?utm_source=infinite-canvas", logo: "/sponsors/kunrouai.svg" }),
    sponsor("apimart", { baseUrl: "https://api.apimart.ai", website: "https://go.apimart.ai/gh-infinite-canvas", logo: "/sponsors/apimart.png" }),
    sponsor("atlascloud", { baseUrl: "https://api.atlascloud.ai", website: "https://www.atlascloud.ai/zh?utm_source=github&utm_medium=link&utm_campaign=infinite-canvas", logo: "/sponsors/atlascloud.svg" }),
    sponsor("metaso", { baseUrl: "https://metaso.cn/api", website: "https://metaso.cn/minimax-h3/?s=inf", logo: "/sponsors/metaso.jpg" }),
    sponsor("88api", { baseUrl: "https://88api.ai", website: "https://88api.ai/sign-up?aff=zbs9", logo: "/sponsors/88api.png" }),
    sponsor("infistar", { baseUrl: "https://www.infistar.cc", website: "https://www.infistar.cc/register?aff=4X3V9NA9&ref_source=link", logo: "/sponsors/infistar.png" }),
    sponsor("compshare", { baseUrl: "https://api.modelverse.cn", website: "https://www.compshare.cn/video-studio?ytag=GPU_YY_YX_git_infinite-canvas", logo: "/sponsors/compshare.svg" }),
    sponsor("packycode", { baseUrl: "https://www.packyapi.com", website: "https://www.packyapi.com/register?aff=34VV", logo: "/sponsors/packycode.png" }),
    sponsor("klong", { baseUrl: "https://api.klong.lat", website: "https://api.klong.lat", logo: "/sponsors/klong.png" }),
    sponsor("heyroute", { baseUrl: "https://heyroute.ai", website: "https://heyroute.ai/basketikun", logo: "/sponsors/heyroute.svg" }),
];
