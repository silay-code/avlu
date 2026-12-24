/** Kalıcılığı olmayan depo: tarayıcı önizlemesi ve testler için. */
export class MemoryStore {
  constructor(initial) { this.data = initial(); }
  save() {}
}
