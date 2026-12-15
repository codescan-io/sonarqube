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
};

/**
 * Issue column link: file path with `:L` line when known. Long paths are middle-trimmed to the column width
 * (`codeql-doc-.....api.js:L12`); the full path stays on hover.
 */
export default function IssueLocationLink({ issue }: Readonly<{ issue: IssueRef }>) {
  const full = formatIssueLocation(issue.filePath, issue.line, issue.issueKey);
  const path = issue.filePath ?? issue.issueKey;
  const label = <FittedLocation full={full} line={issue.line} path={path} />;

  if (issue.projectKey) {
    return (
      <LinkStandalone
        className="sw-block sw-min-w-0"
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
    <span className="sw-block sw-min-w-0" title={full}>
      {label}
    </span>
  );
}

function FittedLocation({
  full,
  line,
  path,
}: Readonly<{ full: string; line?: number; path: string }>) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [shown, setShown] = React.useState(full);

  React.useLayoutEffect(() => {
    const el = ref.current;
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
      setShown(fitIssueLocation(path, line, width, measure));
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [full, line, path]);

  return (
    <span className="sw-block sw-w-full sw-overflow-hidden sw-whitespace-nowrap" ref={ref}>
      {shown}
    </span>
  );
}
