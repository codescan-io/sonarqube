/*
 * SonarQube
 * Copyright (C) 2009-2024 SonarSource SA
 * mailto:info AT sonarsource DOT com
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */

import * as React from 'react';
import { AnalyticsSection, sectionId } from './report';

/** Space left between the sticky header and the top of a section scrolled to. */
export const SECTION_GAP_PX = 16;

/** Id of the period bar, which sticks below the header on tabs that have one. */
export const PERIOD_BAR_ID = 'analytics-period-bar';

/**
 * Height of the application's sticky header: the global navigation, the organization navigation portaled into it, and
 * any announcement or notification shown above them. Measured each time, as those come and go.
 */
function stickyHeader() {
  return document.getElementById('component-nav-portal')?.parentElement ?? undefined;
}

function stickyHeaderHeight() {
  const header = stickyHeader();
  return header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
}

/** Where an element kept in view should stick, in the window: just below the sticky header. */
function stickyOffset() {
  return stickyHeaderHeight() + SECTION_GAP_PX;
}

/** Where the top of a section scrolled to should be, in the window: below the sticky header and period bar. */
export function sectionScrollOffset() {
  const bar = document.getElementById(PERIOD_BAR_ID);
  return stickyOffset() + (bar ? bar.getBoundingClientRect().height : 0);
}

/** Scrolls an element to just below the sticky header, rather than to the top of the window behind it. */
export function scrollBelowHeader(element: HTMLElement, smooth = true) {
  element.style.scrollMarginTop = `${sectionScrollOffset()}px`;
  element.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
}

/** Stops an in-flight smooth scroll so the user can take over without the page fighting them. */
export function cancelSmoothScroll() {
  window.scrollTo(window.scrollX, window.scrollY);
}

/**
 * Where an element kept in view while the page scrolls, such as the side panel, should stick: just below the sticky
 * header. Follows the header as it grows or shrinks, and as it moves while the page scrolls: part of it, such as the
 * organization's row, scrolls away before the rest sticks.
 */
export function useStickyTop() {
  const [top, setTop] = React.useState(stickyOffset);
  React.useEffect(() => {
    const header = stickyHeader();
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const next = stickyOffset();
      // Ignore sub-pixel header jitter: rewriting sticky `top` on every scroll frame makes the bar bounce.
      setTop((current) => (Math.abs(current - next) < 1 ? current : next));
    };
    // measured at most once a frame, however many scroll events arrive in it
    const schedule = () => {
      if (frame === undefined) {
        frame = requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    const observer =
      header !== undefined && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(schedule)
        : undefined;
    if (header !== undefined) {
      observer?.observe(header);
    }
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, []);
  return top;
}

/**
 * Tracks which section is under the sticky header as the page scrolls, so the side panel can mark it current.
 * Calls onActive only when the active section changes. A short last section that never reaches the sticky line still
 * becomes current once the page cannot scroll further.
 */
export function useSectionScrollSpy(
  sections: AnalyticsSection[],
  onActive: (section: AnalyticsSection) => void,
) {
  const onActiveRef = React.useRef(onActive);
  onActiveRef.current = onActive;
  const last = React.useRef<AnalyticsSection>();

  React.useEffect(() => {
    if (sections.length === 0) {
      return undefined;
    }
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const offset = sectionScrollOffset() + SCROLL_SPY_SLACK_PX;
      let active = sections[0];
      for (const section of sections) {
        const target = document.getElementById(sectionId(section));
        if (target !== null && target.getBoundingClientRect().top <= offset) {
          active = section;
        }
      }
      // short final sections often cannot reach the sticky line; at the bottom they are still what is on screen
      if (atPageBottom()) {
        active = sections[sections.length - 1];
      }
      if (active !== last.current) {
        last.current = active;
        onActiveRef.current(active);
      }
    };
    const schedule = () => {
      if (frame === undefined) {
        frame = requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [sections]);
}

/** How far below the sticky offset a section's top may sit and still count as the current one. */
const SCROLL_SPY_SLACK_PX = 8;

function atPageBottom() {
  const root = document.documentElement;
  return window.innerHeight + window.scrollY >= root.scrollHeight - SCROLL_SPY_BOTTOM_PX;
}

const SCROLL_SPY_BOTTOM_PX = 8;
