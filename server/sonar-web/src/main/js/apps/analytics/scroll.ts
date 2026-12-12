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
export function scrollBelowHeader(element: HTMLElement) {
  element.style.scrollMarginTop = `${sectionScrollOffset()}px`;
  element.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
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
      setTop(stickyOffset());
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
