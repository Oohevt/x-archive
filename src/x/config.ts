import type { ArchiveCategory } from "../shared/types";

/**
 * X's private GraphQL query ids and feature switches are not a public API.
 * Keep every volatile value in this file so an X frontend release can be
 * accommodated without touching the sync or persistence layers.
 *
 * Verified against the loaded Twillot web bundle on 2026-08-26.
 */

const GRAPHQL_BASE_URL = "https://x.com/i/api/graphql";

export const COMMON_TWEET_FEATURES = {
  articles_preview_enabled: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  communities_web_enable_tweet_community_results_fetch: true,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  longform_notetweets_consumption_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  responsive_web_graphql_exclude_directive_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  rweb_tipjar_consumption_enabled: true,
  rweb_video_timestamps_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_awards_web_tipping_enabled: false,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled:
    true,
  tweetypie_unmention_optimization_enabled: true,
  verified_phone_label_enabled: false,
  view_counts_everywhere_api_enabled: true,
} as const;

export const BOOKMARK_FEATURES = {
  rweb_video_screen_enabled: false,
  rweb_cashtags_enabled: true,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_profile_redirect_enabled: false,
  rweb_tipjar_consumption_enabled: false,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  premium_content_api_read_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
  responsive_web_grok_analyze_post_followups_enabled: true,
  rweb_cashtags_composer_attachment_enabled: true,
  responsive_web_jetfuel_frame: true,
  responsive_web_grok_share_attachment_enabled: true,
  responsive_web_grok_annotations_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  rweb_conversational_replies_downvote_enabled: false,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  content_disclosure_indicator_enabled: true,
  content_disclosure_ai_generated_indicator_enabled: true,
  responsive_web_grok_show_grok_translated_post: true,
  responsive_web_grok_analysis_button_from_backend: true,
  post_ctas_fetch_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled:
    true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: false,
  responsive_web_grok_image_annotation_enabled: true,
  responsive_web_grok_imagine_annotation_enabled: true,
  responsive_web_grok_community_note_auto_translation_is_enabled: true,
  responsive_web_enhance_cards_enabled: false,
} as const;

export const FOLLOWING_FEATURES = {
  articles_preview_enabled: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  communities_web_enable_tweet_community_results_fetch: true,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  longform_notetweets_consumption_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  payments_enabled: false,
  premium_content_api_read_enabled: false,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_grok_analysis_button_from_backend: false,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
  responsive_web_grok_analyze_post_followups_enabled: true,
  responsive_web_grok_image_annotation_enabled: true,
  responsive_web_grok_share_attachment_enabled: true,
  responsive_web_grok_show_grok_translated_post: false,
  responsive_web_jetfuel_frame: false,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  rweb_tipjar_consumption_enabled: true,
  rweb_video_screen_enabled: false,
  standardized_nudges_misinfo: true,
  tweet_awards_web_tipping_enabled: false,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled:
    true,
  verified_phone_label_enabled: false,
  view_counts_everywhere_api_enabled: true,
} as const;

export interface XOperationConfig {
  category: ArchiveCategory;
  queryId: string;
  operationName: string;
  endpoint: string;
  features: Readonly<Record<string, boolean>>;
  fieldToggles?: Readonly<Record<string, boolean>>;
}

function operation(
  category: ArchiveCategory,
  queryId: string,
  operationName: string,
  features: Readonly<Record<string, boolean>>,
  fieldToggles?: Readonly<Record<string, boolean>>,
): XOperationConfig {
  return {
    category,
    queryId,
    operationName,
    endpoint: `${GRAPHQL_BASE_URL}/${queryId}/${operationName}`,
    features,
    fieldToggles,
  };
}

export const X_OPERATIONS: Record<ArchiveCategory, XOperationConfig> = {
  bookmark: operation(
    "bookmark",
    "tUVliYsHyxrQIT4HXUWNdA",
    "Bookmarks",
    BOOKMARK_FEATURES,
  ),
  like: operation(
    "like",
    "Ov0pT_9__tQmK-XIzOf7pQ",
    "Likes",
    COMMON_TWEET_FEATURES,
    { withArticlePlainText: false },
  ),
  following: operation(
    "following",
    // 换用 Twillot 在售版本使用的 query id。此前的 qGZZDF3mp91q7X22s3HxpA
    // 来源不明，且在 Twillot 任何版本中都不存在，而同一操作的 features
    // 与 variables 都逐项照抄自 Twillot——只有这一个值是孤值。
    // 未在登录态下验证，若仍报 404 见 docs/reverse-engineering/README.md。
    "UEMg7scHEoC_FsYmXhkRkQ",
    "Following",
    FOLLOWING_FEATURES,
  ),
};

/**
 * 写操作。与读取不同，X 对这些请求一律要求真实的 x-client-transaction-id，
 * 且它们在 X 侧不可撤销——调用方必须先向用户确认。
 *
 * 取关走 REST：X 至今没有把 unfollow 迁到 GraphQL，
 * friendships/destroy.json 仍是网页端实际使用的接口。
 */
export const X_MUTATIONS = {
  removeBookmark: {
    kind: "graphql",
    endpoint: `${GRAPHQL_BASE_URL}/Wlmlj2-xzyS1GN3a6cj-mQ/DeleteBookmark`,
    queryId: "Wlmlj2-xzyS1GN3a6cj-mQ",
  },
  removeLike: {
    kind: "graphql",
    endpoint: `${GRAPHQL_BASE_URL}/ZYKSe-w7KEslx3JhSIk5LA/UnfavoriteTweet`,
    queryId: "ZYKSe-w7KEslx3JhSIk5LA",
  },
  unfollow: {
    kind: "rest",
    endpoint: "https://x.com/i/api/1.1/friendships/destroy.json",
  },
} as const;

/** friendships/destroy.json 要求网页端这一整套 include_* 开关。 */
export const UNFOLLOW_FORM_FIELDS = [
  "include_profile_interstitial_type=1",
  "include_blocking=1",
  "include_blocked_by=1",
  "include_followed_by=1",
  "include_want_retweets=1",
  "include_mute_edge=1",
  "include_can_dm=1",
  "include_can_media_tag=1",
  "include_ext_is_blue_verified=1",
  "include_ext_verified_type=1",
  "include_ext_profile_image_shape=1",
  "skip_status=1",
].join("&");

export const X_HOME_URL = "https://x.com/";
export const X_CONNECT_URL =
  "https://x.com/i/bookmarks?x-archive-connect=1";

export const X_PROFILE_ENDPOINTS = {
  verifyCredentials: [
    "https://x.com/i/api/1.1/account/verify_credentials.json?include_entities=false&skip_status=true",
    "https://api.x.com/1.1/account/verify_credentials.json?include_entities=false&skip_status=true",
  ],
  accountSettings: "https://x.com/i/api/1.1/account/settings.json",
  userByScreenName: {
    queryId: "L_eCyvUxu-QprwFaWK0Wyg",
    operationName: "UserByScreenName",
    endpoint:
      `${GRAPHQL_BASE_URL}/L_eCyvUxu-QprwFaWK0Wyg/UserByScreenName`,
  },
} as const;

/**
 * X 的这几条时间线在 count 偏大时会提前给出终止 cursor：请求 100 条只回
 * 一部分，随后的 cursor 直接指向空页，同步于是"成功"结束在半途——数量
 * 对不上，却没有任何报错。
 *
 * 两档策略：优先按 PREFERRED_PAGE_SIZE 请求，减少大归档的请求数；一旦
 * 页面返回不满额就降回 SYNC_PAGE_SIZE 安全档复核，终止判定只在安全档
 * 可信（见 syncCursor.shouldDemotePageSize）。
 */
export const PREFERRED_PAGE_SIZE = 50;
export const SYNC_PAGE_SIZE = 20;

/**
 * Persist the remote query contract with each checkpoint. A changed Likes
 * contract must be replayed from the beginning once; its previous cursor is
 * not safe to resume against a different query id or page size.
 */
/**
 * 归档记录的字段版本。当解析结果的结构发生变化——而非远端契约变化——时
 * 递增它，已存记录会在下次同步时全量重放并补上新字段。
 *
 * 2: media.variants，用于视频画质切换。
 * 3: 清晰度标签改按短边命名，并附带完整分辨率。旧记录里竖屏视频的标签
 *    是虚高的（1046x1860 被标成 1860p），必须重放才能纠正。
 * 4: 协议升级改为三个分类都会全量重放。此前只逼点赞重跑，书签增量会
 *    把 schema:3 写进 checkpoint 却不重拉，竖屏标签与 variants 一直是旧的。
 */
const ARCHIVE_SCHEMA_REVISION = 4;

export function syncProtocolRevision(category: ArchiveCategory): string {
  return `${category}:${X_OPERATIONS[category].queryId}:page-size:adaptive:schema:${ARCHIVE_SCHEMA_REVISION}`;
}
