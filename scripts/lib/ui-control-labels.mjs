import { createRequire } from 'node:module'

const requireWeb = createRequire(new URL('../../apps/web/package.json', import.meta.url))
const ts = requireWeb('typescript')
const controls = new Set(['Input', 'Select', 'Textarea'])

function attribute(opening, name) {
  return opening.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === name)
}

function textValue(attr) {
  if (!attr?.initializer) return undefined
  const value = attr.initializer
  if (ts.isStringLiteral(value)) return value.text
  if (ts.isJsxExpression(value) && value.expression && ts.isStringLiteral(value.expression)) return value.expression.text
  return undefined
}

function hasValue(attr) {
  if (!attr?.initializer) return false
  const value = textValue(attr)
  if (value !== undefined) return Boolean(value.trim())
  const expression = attr.initializer.expression
  return Boolean(expression && !['undefined', 'null', 'false'].includes(expression.getText()))
}

function hasText(node) {
  return node.children.some(child => {
    if (ts.isJsxText(child)) return Boolean(child.text.trim())
    if (ts.isJsxExpression(child)) return Boolean(child.expression)
    if (ts.isJsxElement(child)) return hasText(child)
    return false
  })
}

// 逐控件检查：同文件的其他字段标签不能替缺失标签的字段通过审计。
export function findUnlabeledControls(source, filename = 'component.tsx') {
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const labels = new Set()
  const namedElements = new Set()
  function collect(node) {
    if (ts.isJsxElement(node) && hasText(node)) {
      const opening = node.openingElement
      const id = textValue(attribute(opening, 'id'))
      if (id) namedElements.add(id)
      if (opening.tagName.getText() === 'label') {
        const target = textValue(attribute(opening, 'htmlFor'))
        if (target) labels.add(target)
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(ast)
  const findings = []
  function inspect(node) {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
    if (opening && controls.has(opening.tagName.getText())) {
      const hidden = attribute(opening, 'hidden')
      const isHidden = hidden && (!hidden.initializer || hidden.initializer.getText() === '{true}')
      const id = textValue(attribute(opening, 'id'))
      const labelledBy = textValue(attribute(opening, 'aria-labelledby'))
      let named = isHidden || textValue(attribute(opening, 'type')) === 'hidden'
        || hasValue(attribute(opening, 'aria-label'))
        || Boolean(labelledBy?.trim().split(/\s+/).some(target => namedElements.has(target)))
        || Boolean(id && labels.has(id))
      for (let parent = node.parent; parent && !named; parent = parent.parent) {
        if (!ts.isJsxElement(parent)) continue
        const tag = parent.openingElement.tagName.getText()
        const target = textValue(attribute(parent.openingElement, 'htmlFor'))
        named = (tag === 'label' && (!target || target === id) && hasText(parent))
          || (tag === 'FormField' && hasValue(attribute(parent.openingElement, 'label')))
      }
      if (!named) {
        const position = ast.getLineAndCharacterOfPosition(opening.getStart(ast))
        findings.push({ control: opening.tagName.getText(), line: position.line + 1 })
      }
    }
    ts.forEachChild(node, inspect)
  }
  inspect(ast)
  return findings
}
