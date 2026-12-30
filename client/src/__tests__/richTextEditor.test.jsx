// The editor must give back what an entry already holds, and undo dictation.
import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RichTextEditor from '../components/RichTextEditor'
import { toDocument, toHtml } from '../utils/entryDocument'

const roundTrip = (html) => toHtml(toDocument(html))

describe('stored HTML', () => {
  it.each([
    ['a bare line', 'Hello'],
    ['lines as Chrome typed them', 'One<div>Two</div><div><br></div><div>Three</div>'],
    ['bold and links', 'A <b>bold</b> <i>word</i> <u>and</u> <s>more</s> <a href="https://a.b">link</a>'],
    ['a list', '<ul><li>a</li><li>b</li></ul>'],
    ['a list after a line', 'Todo<ul><li>a</li><li><b>b</b></li></ul>'],
    ['a list in a list', '<ul><li>a<ul><li>b</li></ul></li></ul>'],
    ['a numbered list', '<ol><li>a</li></ol>'],
    ['a line break', 'a<br>b'],
    ['two line breaks', 'a<br><br>b'],
    ['a quote', '<blockquote><div>q</div></blockquote>'],
    ['a heading', '<h2>t</h2><div>x</div>'],
    ['lines from the API', '<div>a</div><div>b</div>'.replace('<div>a</div>', 'a')],
  ])('is unchanged: %s', (_name, html) => expect(roundTrip(html)).toBe(html))

  it.each([
    ['the server\'s first line', '<div>a</div><div>b</div>', 'a<div>b</div>'],
    ['Chrome\'s "indent"', '<ul><li>a</li><ul><li>b</li></ul></ul>', '<ul><li>a<ul><li>b</li></ul></li></ul>'],
    ['paragraphs', '<p>a</p><p>b</p>', 'a<div>b</div>'],
    ['a trailing <br>', 'a<br>', 'a'],
    ['a wrapper', '<div><div>a</div><div>b</div></div>', 'a<div>b</div>'],
    ['an empty first line', '<br><div>a</div>', '<div><br></div><div>a</div>'],
    ['nothing', '<br>', ''],
    ['nothing at all', '', ''],
  ])('keeps the same lines: %s', (_name, html, expected) => {
    expect(roundTrip(html)).toBe(expected)
    expect(roundTrip(expected)).toBe(expected)
  })

  it('keeps every word of what it has no equivalent for', () => {
    const html = '<table><tr><td>a</td><td>b</td></tr></table><details><summary>s</summary>d</details><span style="color:red">e</span>'
    expect(toDocument(html).textBetween(0, toDocument(html).content.size, '|')).toBe('a|b|sde')
  })
})

describe('undo', () => {
  const open = (value) => {
    const ref = createRef()
    const onChange = vi.fn()
    render(<RichTextEditor ref={ref} value={value} onChange={onChange} placeholder="Type" />)
    return { voice: ref.current, onChange, saved: () => onChange.mock.lastCall?.[0] }
  }
  const undo = () => fireEvent.click(screen.getByTitle('Undo'))

  it('takes back dictation one phrase at a time, and nothing before it', () => {
    const { voice, saved } = open('Before.')
    act(() => voice.dictate({ text: 'One.', partial: 'tw' }))
    act(() => voice.dictate({ text: 'Two.', partial: '' }))
    act(() => voice.endDictation())
    expect(saved()).toBe('Before. One. Two.')
    undo()
    expect(saved()).toBe('Before. One.')
    undo()
    expect(saved()).toBe('Before.')
    undo()
    expect(saved()).toBe('Before.')
  })

  it('takes back a whole transcript', async () => {
    const { voice, saved } = open('Before.')
    await act(() => voice.insertTypedText('A long transcript.'))
    expect(saved()).toBe('Before. A long transcript.')
    undo()
    expect(saved()).toBe('Before.')
  })

  it('never reports a change for opening, or for words that may still change', () => {
    const { voice, onChange } = open('<p>a</p>')
    act(() => voice.dictate({ text: '', partial: 'maybe' }))
    act(() => voice.endDictation())
    expect(onChange).not.toHaveBeenCalled()
  })
})

it('holds dictated words while the keyboard composes one, and loses none when closed there', async () => {
  const ref = createRef()
  const onChange = vi.fn()
  const { unmount } = render(<RichTextEditor ref={ref} value="abc" onChange={onChange} placeholder="Type" />)
  fireEvent.compositionStart(document.querySelector('[contenteditable]'))
  act(() => ref.current.dictate({ text: 'One.', partial: '' }))
  act(() => ref.current.dictate({ text: 'Two.', partial: 'th' }))
  expect(onChange).not.toHaveBeenCalled()
  unmount()
  expect(onChange).toHaveBeenLastCalledWith('abc One. Two.')
})
