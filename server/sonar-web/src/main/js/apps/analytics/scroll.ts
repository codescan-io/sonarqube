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
const SECTION_GAP_PX = 16;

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

/** Where the top of a section scrolled to should be, in the window: just below the sticky header. */
export function sectionScrollOffset() {
  return stickyHeaderHeight() + SECTION_GAP_PX;
}

/** Scrolls an element to just below the sticky header, rather than to the top of the window behind it. */
export function scrollBelowHeader(element: HTMLElement) {
  element.style.scrollMarginTop = `${sectionScrollOffset()}px`;
  element.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

/**
 * Where an element kept in view while the page scrolls, such as the side panel, should stick: just below the sticky
 * header. Follows the header as it grows or shrinks.
 */
export function useStickyTop() {
  const [top, setTop] = React.useState(sectionScrollOffset);
  React.useEffect(() => {
    const header = stickyHeader();
    const update = () => setTop(sectionScrollOffset());
    update();
    if (header === undefined || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return top;
}
