/** 子作用域只保存自己的绑定，外层绑定按需查找。 */
export class ScopedBindings<T extends string | object> {
  private readonly parent: ScopedBindings<T> | undefined
  private values: Map<string, T> | undefined

  constructor(parent?: ScopedBindings<T>) {
    this.parent = parent
  }

  get(name: string, stopBefore?: ScopedBindings<T>): T | undefined {
    for (let scope: ScopedBindings<T> | undefined = this; scope && scope !== stopBefore; scope = scope.parent) {
      const found = scope.values?.get(name)
      if (found !== undefined) return found
    }
    return undefined
  }

  has(name: string): boolean {
    return this.get(name) !== undefined
  }

  set(name: string, value: T): void {
    (this.values ??= new Map()).set(name, value)
  }

  child(): ScopedBindings<T> {
    return new ScopedBindings(this)
  }
}
