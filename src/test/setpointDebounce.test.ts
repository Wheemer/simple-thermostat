import SimpleThermostat from '../main'

const tagName = 'simple-thermostat-real-debounce-test'

function createCard() {
  if (!customElements.get(tagName)) {
    customElements.define(tagName, SimpleThermostat)
  }

  return document.createElement(tagName) as SimpleThermostat
}

function createHass(callService: jest.Mock) {
  return {
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: {
          temperature: 68,
          current_temperature: 68,
          min_temp: 45,
          max_temp: 90,
        },
      },
    },
    config: {
      unit_system: {
        temperature: '°F',
      },
    },
    localize: (key: string) => key,
    callService,
  }
}

test('rapid setpoint changes are collapsed into one final service call', async () => {
  jest.useFakeTimers()
  document.body.innerHTML = ''
  const callService = jest.fn()
  const card = createCard()
  document.body.appendChild(card)

  card.setConfig({
    entity: 'climate.living_room',
    header: false,
    control: false,
    step_size: 1,
    decimals: 0,
  } as any)
  card.hass = createHass(callService)

  await card.updateComplete

  card.setTemperature(1, 'temperature')
  jest.advanceTimersByTime(50)
  card.setTemperature(1, 'temperature')
  jest.advanceTimersByTime(50)
  card.setTemperature(1, 'temperature')
  jest.advanceTimersByTime(50)
  card.setTemperature(1, 'temperature')

  jest.advanceTimersByTime(499)
  expect(callService).not.toHaveBeenCalled()

  jest.advanceTimersByTime(1)
  expect(callService).toHaveBeenCalledTimes(1)
  expect(callService).toHaveBeenCalledWith('climate', 'set_temperature', {
    entity_id: 'climate.living_room',
    temperature: 72,
  })

  jest.useRealTimers()
})

test('fractional steps keep their precision even with whole-number display', async () => {
  const callService = jest.fn()
  const card = createCard()
  card.setConfig({
    entity: 'climate.living_room',
    header: false,
    step_size: 0.5,
    decimals: 0,
    setpoint_debounce_ms: 0,
  })
  card.hass = createHass(callService)
  document.body.appendChild(card)
  try {
    await card.updateComplete
    expect(card._stepSetpoint('temperature', -1, 45, 90)).toBe(true)
    expect(callService).toHaveBeenLastCalledWith('climate', 'set_temperature', {
      entity_id: 'climate.living_room',
      temperature: 67.5,
    })
    expect(card._stepSetpoint('temperature', -1, 45, 90)).toBe(true)
    expect(callService).toHaveBeenLastCalledWith('climate', 'set_temperature', {
      entity_id: 'climate.living_room',
      temperature: 67,
    })
  } finally {
    card.remove()
  }
})

test.each([
  [0, 1, 45],
  [100, -1, 90],
] as const)(
  'steps an out-of-range OFF value %s back into range',
  async (value, direction, target) => {
    const callService = jest.fn()
    const card = createCard()
    const hass = createHass(callService)
    const state = hass.states['climate.living_room']
    state.state = 'off'
    state.attributes.temperature = value
    card.setConfig({
      entity: 'climate.living_room',
      header: false,
      step_size: 0.5,
      setpoint_debounce_ms: 0,
    })
    card.hass = hass
    document.body.appendChild(card)
    try {
      await card.updateComplete
      const button = card.shadowRoot?.querySelector<HTMLButtonElement>(
        `.thermostat-trigger.${direction === 1 ? 'increase' : 'decrease'}`
      )
      expect(button?.disabled).toBe(false)
      button?.click()
      expect(callService).toHaveBeenCalledWith('climate', 'set_temperature', {
        entity_id: 'climate.living_room',
        temperature: target,
      })
    } finally {
      card.remove()
    }
  }
)

test.each([
  [0, 0, 0, 'increase', 45, 45],
  [0, 0, 1, 'increase', 45, 45],
  [100, 100, 1, 'decrease', 90, 90],
  [60, 0, 1, 'increase', 60, 60],
  [60, 72, 1, 'increase', 60, 72.5],
] as const)(
  'keeps both OFF targets in range from low %s and high %s',
  async (low, high, index, direction, expectedLow, expectedHigh) => {
    const callService = jest.fn()
    const card = createCard()
    const hass = createHass(callService)
    const state = hass.states['climate.living_room']
    state.state = 'off'
    Object.assign(state.attributes, {
      target_temp_low: low,
      target_temp_high: high,
    })
    card.setConfig({
      entity: 'climate.living_room',
      header: false,
      step_size: 0.5,
      setpoint_debounce_ms: 0,
    })
    card.hass = hass
    document.body.appendChild(card)
    try {
      await card.updateComplete
      const button = card.shadowRoot?.querySelectorAll<HTMLButtonElement>(
        `.thermostat-trigger.${direction}`
      )[index]
      expect(button?.disabled).toBe(false)
      button?.click()
      expect(callService).toHaveBeenCalledTimes(1)
      expect(callService).toHaveBeenCalledWith('climate', 'set_temperature', {
        entity_id: 'climate.living_room',
        target_temp_low: expectedLow,
        target_temp_high: expectedHigh,
      })
    } finally {
      card.remove()
    }
  }
)
