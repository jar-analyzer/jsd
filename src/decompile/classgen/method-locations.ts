import type { MethodInfo } from '../../classfile/model.js';
import type { NestedSource } from './index.js';

export interface MethodLocation {
  owner: string;
  name: string;
  descriptor: string;
  offset: number;
  length: number;
}

export class MethodLocations {
  private readonly marks = new Map<number, MethodLocation>();

  constructor(private readonly owner: string) {}

  add(method: MethodInfo, line: number, offset: number, length: number): void {
    this.marks.set(line, {
      owner: this.owner,
      name: method.name,
      descriptor: method.descriptor,
      offset,
      length,
    });
  }

  resolve(
    source: string,
    head: string[],
    body: string[],
    nested: NestedSource[],
  ): MethodLocation[] {
    if (!this.marks.size && !nested.length) return [];
    const locations: MethodLocation[] = [];
    let cursor = 0;
    const advance = (text: string, start: number, end: number): void => {
      for (let i = start; i < end; i++) {
        if (/\s/.test(text[i])) continue;
        while (/\s/.test(source[cursor])) cursor++;
        if (text[i] !== source[cursor]) {
          cursor = source.length;
          return;
        }
        cursor++;
      }
    };
    const record = (text: string, mark: MethodLocation): void => {
      while (/\s/.test(source[cursor])) cursor++;
      const name = text.slice(mark.offset, mark.offset + mark.length);
      if (name && source.startsWith(name, cursor)) locations.push({ ...mark, offset: cursor });
    };
    for (const line of head) advance(line, 0, line.length);
    for (let i = 0; i < body.length - 1; i++) {
      const line = body[i];
      const mark = this.marks.get(i);
      if (mark) {
        advance(line, 0, mark.offset);
        record(line, mark);
      }
      advance(line, mark?.offset ?? 0, line.length);
    }
    for (const child of nested) {
      let start = 0;
      for (const mark of child.methodLocations ?? []) {
        advance(child.source, start, mark.offset);
        record(child.source, mark);
        start = mark.offset;
      }
      advance(child.source, start, child.source.length);
    }
    return locations;
  }
}
