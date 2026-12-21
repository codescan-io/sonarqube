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

import { LinkStandalone } from '@sonarsource/echoes-react';
import * as React from 'react';
import { getComponentIssuesUrl } from '../../../helpers/urls';
import { fitIssueLocation, formatIssueLocation } from '../issueLocation';

type IssueRef = {
  filePath?: string;
  issueKey: string;
  line?: number;
  projectKey?: string;
  projectName?: string;
};

/** Fallback char budget before the column width is measured. */
const INITIAL_CHARS = 36;

/**
 * Issue column link: `repo/file....name:L12`, sized to the column width. Full label on hover.
 */
export default function IssueLocationLink({ issue }: Readonly<{ issue: IssueRef }>) {
  const project = issue.projectName ?? issue.projectKey;
  const full = formatIssueLocation(issue.filePath, issue.line, issue.issueKey, project);
  const path = issue.filePath ?? issue.issueKey;
  const label = <FittedLocation full={full} line={issue.line} path={path} project={project} />;

  if (issue.projectKey) {
    return (
      <LinkStandalone
        className="sw-block sw-w-full sw-min-w-0"
        title={full}
        to={getComponentIssuesUrl(issue.projectKey, {
          issues: issue.issueKey,
          open: issue.issueKey,
        })}
      >
        {label}
      </LinkStandalone>
    );
  }
  return (
    <span className="sw-block sw-w-full sw-min-w-0" title={full}>
      {label}
    </span>
  );
}

/**
 * Measures a stable full-width box (not the text itself) so fitting cannot collapse the column,
 * then middle-trims to that pixel width. No CSS text-overflow — that was stacking a second `...`
 * and eating `:L`.
 */
function FittedLocation({
  full,
  line,
  path,
  project,
}: Readonly<{ full: string; line?: number; path: string; project?: string }>) {
  const widthRef = React.useRef<HTMLSpanElement>(null);
  const [shown, setShown] = React.useState(() =>
    fitIssueLocation(path, line, INITIAL_CHARS, (value) => value.length, project),
  );

  React.useLayoutEffect(() => {
    const el = widthRef.current;
    if (el === null) {
      return undefined;
    }
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context === null) {
      return undefined;
    }

    const fit = () => {
      const width = el.clientWidth;
      if (width <= 0) {
        return;
      }
      const style = getComputedStyle(el);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`.trim();
      const measure = (value: string) => context.measureText(value).width;
      // Leave a couple of pixels so the label does not flush against the next column.
      setShown(fitIssueLocation(path, line, Math.max(0, width - 2), measure, project));
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [full, line, path, project]);

  return (
    <span className="sw-block sw-w-full sw-min-w-0" ref={widthRef}>
      <span className="sw-block sw-overflow-hidden sw-whitespace-nowrap">{shown}</span>
    </span>
  );
}
