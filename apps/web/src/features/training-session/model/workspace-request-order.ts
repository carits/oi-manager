/** 轮询、事件和操作刷新共用一个顺序；作用域变化或卸载立即作废旧请求。 */
export class WorkspaceRequestOrder {
  private sequence = 0
  private revision = -1
  constructor(private scope: string) {}

  changeScope(scope: string) {
    if (scope === this.scope) return
    this.scope = scope
    this.revision = -1
    this.invalidate()
  }

  invalidate() { this.sequence++ }

  begin(scope: string) {
    const sequence = ++this.sequence
    const current = () => this.scope === scope && this.sequence === sequence
    return {
      current,
      accept: (revision: number) => {
        if (!current() || !Number.isSafeInteger(revision) || revision < this.revision) return false
        this.revision = revision
        return true
      },
    }
  }
}
