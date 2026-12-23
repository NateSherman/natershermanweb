import assert from 'node:assert/strict'
import test from 'node:test'
import { buildChapters, findMentionPositions, resolveSelection } from '../src/portfolio.js'
import { createPortfolioNavigator } from '../src/portfolioNavigator.js'

const portfolio = {
  companies: [
    { id: 'acme', name: 'Acme Corp', aliases: ['Acme'], category: 'Professional experience' },
    { id: 'globex', name: 'Globex', category: 'Professional experience' },
    { id: 'initech', name: 'Initech', category: 'Consulting work' },
    { id: 'hooli', name: 'Hooli', category: 'Consulting work' }
  ]
}
const chapters = buildChapters(portfolio)

function setup() {
  const log = []
  const timers = []
  const navigator = createPortfolioNavigator({
    send: event => log.push(event.type === 'response.create' ? 'speak' : event.item.type),
    show: id => log.push(`show ${id}`),
    resolve: id => resolveSelection(chapters, id),
    findMentions: text => findMentionPositions(portfolio, text),
    now: () => 0,
    setTimer: (callback, wait) => { callback.wait = wait; return timers.push(callback) },
    clearTimer: () => { timers.length = 0 }
  })
  const emit = (type, fields = {}) => navigator.handleEvent({ type, ...fields })
  const take = () => log.splice(0)
  const call = (...ids) => ({ type: 'function_call', status: 'completed', call_id: 'c1', arguments: JSON.stringify({ ids }) })
  const respond = ({ calls = [], status = 'completed', speech = false } = {}) => {
    emit('response.created')
    if (speech) {
      emit('output_audio_buffer.started')
      emit('response.output_audio_transcript.delta', { delta: 'words' })
    }
    emit('response.done', { response: { status, output: calls } })
  }
  return { navigator, emit, take, call, respond, timers }
}

test('use case: a work summary shows each tab only when its narration begins', () => {
  const { emit, take, call, respond } = setup()
  respond({ calls: [call('globex', 'consulting-work', 'acme')] })
  assert.deepEqual(take(), ['show globex', 'function_call_output', 'speak'])
  for (const next of ['consulting-work', 'acme']) {
    respond({ speech: true })
    assert.deepEqual(take(), [], 'the tab must wait while audio is still playing')
    emit('output_audio_buffer.stopped')
    assert.deepEqual(take(), [`show ${next}`, 'message', 'speak'])
  }
  respond({ speech: true })
  emit('output_audio_buffer.stopped')
  assert.deepEqual(take(), [], 'the walkthrough ends after the last chapter')
})

test('a lead-in sentence finishes before the first tab switches', () => {
  const { emit, take, call, respond } = setup()
  respond({ speech: true, calls: [call('acme')] })
  assert.deepEqual(take(), [])
  emit('output_audio_buffer.stopped')
  assert.deepEqual(take(), ['show acme', 'function_call_output', 'speak'])
})

test('late audio from an earlier response does not switch the tab early', () => {
  const { emit, take, call } = setup()
  const respond = (id, output, speech) => {
    emit('response.created', { response: { id } })
    if (speech) emit('response.output_audio_transcript.delta', { delta: 'words' })
    emit('response.done', { response: { id, status: 'completed', output } })
  }
  respond('greeting', [], true)
  emit('output_audio_buffer.started', { response_id: 'greeting' })
  respond('tool', [call('globex', 'acme')], false)
  assert.deepEqual(take(), [], 'the greeting is still playing')
  emit('output_audio_buffer.stopped', { response_id: 'greeting' })
  assert.deepEqual(take(), ['show globex', 'function_call_output', 'speak'])
  respond('first', [], true)
  emit('output_audio_buffer.stopped', { response_id: 'greeting' })
  assert.deepEqual(take(), [], 'an unrelated stop is ignored')
  emit('output_audio_buffer.started', { response_id: 'first' })
  emit('output_audio_buffer.stopped', { response_id: 'first' })
  assert.deepEqual(take(), ['show acme', 'message', 'speak'])
})

test('interrupting stops the walkthrough and leaves the reply to the server', () => {
  const { emit, take, call, respond } = setup()
  respond({ calls: [call('globex', 'acme')] })
  take()
  emit('response.created')
  emit('output_audio_buffer.started')
  emit('input_audio_buffer.speech_started')
  assert.deepEqual(take(), ['message'], 'the agent is told what was left')
  emit('response.done', { response: { status: 'cancelled', output: [] } })
  emit('output_audio_buffer.cleared')
  respond({ speech: true })
  emit('output_audio_buffer.stopped')
  assert.deepEqual(take(), [])
})

test('after a noise the walkthrough resumes from the chapter that was cut off', () => {
  const sent = []
  const shown = []
  const navigator = createPortfolioNavigator({
    send: event => sent.push(JSON.stringify(event)),
    show: id => shown.push(id),
    resolve: id => resolveSelection(chapters, id)
  })
  const call = ids => ({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'c', arguments: JSON.stringify({ ids }) }] } })
  navigator.handleEvent({ type: 'response.created' })
  navigator.handleEvent(call(['globex', 'acme']))
  navigator.handleEvent({ type: 'response.created' })
  navigator.handleEvent({ type: 'input_audio_buffer.speech_started' })
  assert.match(sent.at(-1), /Still to cover, in order: globex, acme/)
  navigator.handleEvent({ type: 'response.done', response: { status: 'cancelled', output: [] } })
  navigator.handleEvent({ type: 'response.created' })
  navigator.handleEvent(call(['globex', 'acme']))
  assert.deepEqual(shown, ['globex', 'globex'])
  assert.match(sent.at(-2), /pick up where you stopped/)
  navigator.stop()
})

test('tabs follow the company names spoken when the agent skips the tool', () => {
  const { emit, take, timers } = setup()
  emit('response.created')
  emit('output_audio_buffer.started')
  emit('response.output_audio_transcript.delta', { delta: 'I was at Globex. ' })
  emit('response.output_audio_transcript.delta', { delta: 'At Globex I did much, then came Acme Corp.' })
  assert.equal(timers.length, 2)
  assert.ok(timers[0].wait > 0 && timers[1].wait > timers[0].wait, 'each waits until its name is heard')
  timers.forEach(callback => callback())
  assert.deepEqual(take(), ['show globex', 'show acme'])
})

test('an interrupted tool call is still answered', () => {
  const { emit, take, call, respond } = setup()
  respond({ speech: true, calls: [call('acme')] })
  emit('input_audio_buffer.speech_started')
  assert.deepEqual(take(), ['function_call_output'])
})

test('unknown ids and bad arguments never leave the agent silent', () => {
  for (const args of ['{"ids":["nope"]}', 'not json', '{}']) {
    const { take, call, respond } = setup()
    respond({ calls: [{ ...call(), arguments: args }] })
    assert.deepEqual(take(), ['function_call_output', 'speak'])
  }
})

test('the walkthrough continues if the audio-stopped event never arrives', () => {
  const { take, call, respond, timers } = setup()
  respond({ calls: [call('globex', 'acme')] })
  respond({ speech: true })
  take()
  timers[0]()
  assert.deepEqual(take(), ['show acme', 'message', 'speak'])
})

test('company ids resolve to their tab, and names are found in speech', () => {
  assert.equal(resolveSelection(chapters, 'hooli').chapterId, 'consulting-work')
  assert.equal(resolveSelection(chapters, 'hooli').companyId, 'hooli')
  assert.equal(resolveSelection(chapters, 'nope'), null)
  assert.deepEqual(findMentionPositions(portfolio, 'What did you do at acme?'), [{ id: 'acme', index: 19 }])
  assert.deepEqual(findMentionPositions(portfolio, 'acmeology'), [])
})
