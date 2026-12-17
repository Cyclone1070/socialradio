/**
 * Rendered-feed fixtures for Reddit post formats. The attributes and light-DOM
 * media containers follow the logged-out `shreddit-post` markup captured from
 * Reddit on 2026-12-16 (see posts.spec.ts); each exported post represents one
 * supported post kind.
 */

export const TEXT_POST =
  '<shreddit-post permalink="/r/AskReddit/comments/1yh6f0m/whats_a_bad_career_to_enter_right_now/" view-context="CommentsPage" comment-count="4396" created-timestamp="2026-12-10T01:21:29.905000+0000" domain="self.AskReddit" id="t3_1yh6f0m" post-title="What’s a bad career to enter right now?" post-language="en" post-type="text" score="10615" subreddit-prefixed-name="r/AskReddit" author="[deleted]" is-author-deleted=""></shreddit-post>';

export const IMAGE_POST =
  '<shreddit-post permalink="/r/pics/comments/1img001/a_sunset_over_the_bay/" view-context="CommentsPage" comment-count="42" created-timestamp="2026-12-11T02:15:00.000000+0000" domain="i.redd.it" id="t3_1img001" post-title="A sunset over the bay" post-language="en" post-type="image" score="812" subreddit-prefixed-name="r/pics" author="harbour_lens" content-href="https://i.redd.it/abc123sunset.jpeg">' +
  '<div slot="post-header"><img class="avatar" src="https://styles.redditmedia.com/t5_2qh0u/styles/communityIcon.png" alt="Community icon" /></div>' +
  '<div slot="post-media-container"><a href="https://i.redd.it/abc123sunset.jpeg" target="_blank" rel="noopener"><img class="media-lightbox-img" alt="A sunset over the bay" src="https://preview.redd.it/abc123sunset.jpeg?width=640&amp;format=pjpg&amp;auto=webp&amp;s=deadbeef" srcset="https://preview.redd.it/abc123sunset.jpeg?width=320&amp;format=pjpg&amp;auto=webp&amp;s=deadbeef 320w, https://preview.redd.it/abc123sunset.jpeg?width=1080&amp;format=pjpg&amp;auto=webp&amp;s=deadbeef 1080w" /></a></div>' +
  '</shreddit-post>';

export const GALLERY_POST =
  '<shreddit-post permalink="/r/Art/comments/1gal001/three_studies/" view-context="CommentsPage" comment-count="17" created-timestamp="2026-12-11T03:45:10.250000+0000" domain="reddit.com" id="t3_1gal001" post-title="Three studies" post-language="en" post-type="gallery" score="356" subreddit-prefixed-name="r/Art" author="study_keeper" content-href="https://www.reddit.com/gallery/1gal001">' +
  '<div slot="post-media-container"><shreddit-async-loader bundlename="gallery_carousel"><gallery-carousel post-id="t3_1gal001"><ul>' +
  '<li slot="page-1"><img class="media-lightbox-img" src="https://i.redd.it/gal001first.jpeg" alt="First study" /></li>' +
  '<li slot="page-2"><img class="media-lightbox-img" src="https://preview.redd.it/gal001second.png?width=640&amp;format=png&amp;auto=webp&amp;s=bbbb" srcset="https://preview.redd.it/gal001second.png?width=320&amp;format=png&amp;auto=webp&amp;s=bbbb 320w, https://preview.redd.it/gal001second.png?width=1080&amp;format=png&amp;auto=webp&amp;s=bbbb 1080w" alt="Second study" /></li>' +
  '<li slot="page-3"><img class="media-lightbox-img" src="https://i.redd.it/gal001third.webp" alt="Third study" /></li>' +
  '</ul></gallery-carousel></shreddit-async-loader></div>' +
  '</shreddit-post>';

export const LINK_POST =
  '<shreddit-post permalink="/r/worldnews/comments/1link001/harbour_reopens/" view-context="CommentsPage" comment-count="93" created-timestamp="2026-12-12T04:05:06.000000+0000" domain="example.com" id="t3_1link001" post-title="Harbour reopens after storm" post-language="en" post-type="link" score="1420" subreddit-prefixed-name="r/worldnews" author="wire_reader" content-href="https://example.com/story?utm_source=reddit">' +
  '<a data-testid="outbound-link" href="https://example.com/story?utm_source=reddit">example.com</a>' +
  '</shreddit-post>';

export const REDDIT_LINK_POST =
  '<shreddit-post permalink="/r/aww/comments/1cross01/cute_dog/" view-context="CommentsPage" comment-count="5" created-timestamp="2026-12-12T05:06:07.000000+0000" domain="reddit.com" id="t3_1cross01" post-title="Cute dog" post-language="en" post-type="crosspost" score="64" subreddit-prefixed-name="r/aww" author="crossposter" content-href="/r/rarepuppers/comments/1orig001/very_good_dog/">' +
  '<div slot="post-media-container"><a href="/r/rarepuppers/comments/1orig001/very_good_dog/"><img src="https://i.redd.it/orig001dog.jpeg" alt="Very good dog" /></a></div>' +
  '</shreddit-post>';

export const VIDEO_POST =
  '<shreddit-post permalink="/r/nextfuckinglevel/comments/1vid001/close_call/" view-context="CommentsPage" comment-count="210" created-timestamp="2026-12-12T06:07:08.000000+0000" domain="v.redd.it" id="t3_1vid001" post-title="A close call" post-language="en" post-type="video" score="5012" subreddit-prefixed-name="r/nextfuckinglevel" author="clip_chaser" content-href="https://v.redd.it/vid001">' +
  '<div slot="post-media-container"><shreddit-async-loader bundlename="shreddit_player_2_loader"><shreddit-player-2 post-id="t3_1vid001" src="https://v.redd.it/vid001/HLSPlaylist.m3u8" preview="https://external-preview.redd.it/vid001-preview.jpeg"></shreddit-player-2></shreddit-async-loader></div>' +
  '</shreddit-post>';

export const YOUTUBE_LINK_POST =
  '<shreddit-post permalink="/r/videos/comments/1tube001/short_film/" view-context="CommentsPage" comment-count="31" created-timestamp="2026-12-12T07:08:09.000000+0000" domain="youtube.com" id="t3_1tube001" post-title="Short film" post-language="en" post-type="link" score="740" subreddit-prefixed-name="r/videos" author="film_fan" content-href="https://www.youtube.com/watch?v=abc123"></shreddit-post>';

export const UNKNOWN_POST =
  '<shreddit-post permalink="/r/AskReddit/comments/1poll001/best_choice/" view-context="CommentsPage" comment-count="8" created-timestamp="2026-12-12T08:09:10.000000+0000" domain="self.AskReddit" id="t3_1poll001" post-title="Best choice?" post-language="en" post-type="poll" score="12" subreddit-prefixed-name="r/AskReddit" author="poll_maker"></shreddit-post>';
