import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const motion = modules.motion;
beforeEach(() => { document.head.innerHTML = ''; document.body.innerHTML = ''; layOut(); });

/** Runs the check as the tool does: how carousels stand at the start, `meanwhile()` (what the page does), then the check. */
async function check(meanwhile = () => {}) {
  const context = contextFor();
  motion.prepare(context);
  meanwhile();
  return motion.run(context);
}
const carousel = (inside = '') => `<div id="carousel" class="swiper" data-box="0,0,600,300"><div id="track" class="swiper-wrapper" data-box="0,0,1800,300">`
  + `<div class="slide" data-box="0,0,600,300"><a href="/one" data-box="0,0,60,20">One</a></div></div>${inside}</div>`;
const turn = () => { document.getElementById('track').style.transform = 'translateX(-600px)'; };

describe('what moves by itself (WCAG 2.2.2, 2.4.1, 2.3.3)', () => {
  it('finds a carousel that turns by itself with no way to pause it, lists it to check by hand, and asks for reduced motion', async () => {
    document.body.innerHTML = carousel();
    const result = await check(turn);
    expect(summarize(result)).toEqual([
      ['motion-no-pause', 'carousel', 'fail', ['detailTurnsByItself']],
      ['carousel-review', 'carousel', 'review', ['detailTabStops']],
      ['reduced-motion', null, 'fail', ['detailNoReducedMotion']],
    ]);
    expect(result.findings[1].details[0].values.count).toBe(1);
  });

  it('passes a carousel with a pause button and a page with a reduced-motion version', async () => {
    document.head.innerHTML = '<style>@media (prefers-reduced-motion: reduce) { .swiper-wrapper { transition: none; } }</style>';
    document.body.innerHTML = carousel('<button class="autoplay-toggle" data-box="0,0,30,30">Pause</button>');
    expect(summarize(await check(turn))).toEqual([['carousel-review', 'carousel', 'review', ['detailTabStops']]]);
  });

  it('only lists a carousel that stays still', async () => {
    document.body.innerHTML = carousel();
    const result = await check();
    expect(summarize(result)).toEqual([['carousel-review', 'carousel', 'review', ['detailTabStops']]]);
    expect(result.checked).toEqual(['motion-no-pause', 'carousel-review']);
  });

  it('says when slides are announced while they turn by themselves', async () => {
    document.head.innerHTML = '<style>@media (prefers-reduced-motion: reduce) { * { animation: none; } }</style>';
    document.body.innerHTML = carousel().replace('class="swiper-wrapper"', 'class="swiper-wrapper" aria-live="polite"');
    const result = await check(turn);
    expect(result.findings.find((finding) => finding.rule === 'carousel-review').details.map((item) => item.key)).toEqual(['detailTabStops', 'detailLiveWhileMoving']);
  });

  it('finds a marquee and a video that plays by itself without controls, not one with them', async () => {
    document.body.innerHTML = '<marquee id="news" data-box="0,0,600,30">News</marquee><video id="hero" autoplay muted loop data-box="0,40,600,300"></video>'
      + '<video id="player" autoplay controls data-box="0,400,600,300"></video>';
    expect(summarize(await check()).filter(([rule]) => rule === 'motion-no-pause')).toEqual([
      ['motion-no-pause', 'news', 'fail', ['detailMovesByItself']],
      ['motion-no-pause', 'hero', 'fail', ['detailPlaysByItself']],
    ]);
  });

  it('knows carousels by role description and the usual libraries’ classes', () => {
    document.body.innerHTML = '<section id="aria" aria-roledescription="carousel" data-box="0,0,600,300"></section><div id="slick" class="slick-slider" data-box="0,300,600,300"></div>'
      + '<div class="splide" data-box="0,600,20,20"></div>';
    expect(motion.carouselsOf(contextFor()).map((element) => element.id)).toEqual(['aria', 'slick']);
  });
});
