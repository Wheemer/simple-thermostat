import SimpleThermostatEditor, { buildSchema } from '../editor'

const performAction = () => undefined

test('row appearance settings and rows share one editor section', async () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.hass = { states: {}, performAction }
  editor.setConfig({
    entity: 'climate.test',
    header: {},
    entities: [{ entity: 'sensor.test' }],
  })
  document.body.appendChild(editor)
  await editor.updateComplete
  editor.hass = {
    states: {},
    performAction,
    localize: (key) => key === 'ui.common.move_down' ? 'Nach unten' : key,
  }
  await editor.updateComplete
  expect(editor.shadowRoot?.querySelector('[label="Nach unten"]')).not.toBeNull()
  expect(editor.shadowRoot?.querySelector('[label="Move up"]')).not.toBeNull()
  const forms = Array.from(
    editor.shadowRoot!.querySelectorAll('ha-form')
  ) as any[]
  expect(forms).toHaveLength(2)
  expect(schemaNames(forms[0].schema)).not.toContain('layout.entities.display')
  expect(schemaNames(forms[1].schema)).toContain('layout.entities.display')
  expect(
    forms[1].closest('section')!.querySelector('.editor-entity-row')
  ).not.toBeNull()
  forms[1].dispatchEvent(
    new CustomEvent('value-changed', {
      detail: {
        value: {
          ...editor._buildFormData(),
          'layout.entities.display': 'chip',
        },
      },
    })
  )
  expect(editor.config.layout?.entities?.display).toBe('chip')
  expect(editor.config.entities).toEqual([{ entity: 'sensor.test' }])
  editor.remove()
})

test.each(['entity', 'footer'])(
  '%s rows reorder without losing settings',
  async (kind) => {
    if (!customElements.get('simple-thermostat-editor-test')) {
      customElements.define(
        'simple-thermostat-editor-test',
        SimpleThermostatEditor
      )
    }
    const editor = new SimpleThermostatEditor()
    const rows = [
      { entity: 'switch.first', name: 'First', hide_when_off: true },
      { entity: 'switch.second', name: 'Second', icon: 'mdi:fan' },
    ]
    editor.hass = { states: {}, performAction }
    editor.setConfig({
      entity: 'climate.test',
      header: {},
      [kind === 'entity' ? 'entities' : 'footer']: rows,
    })
    document.body.appendChild(editor)
    await editor.updateComplete
    const changed = jest.fn()
    editor.addEventListener('config-changed', changed)
    const buttons = editor.shadowRoot!.querySelectorAll(
      '.editor-row-actions ha-icon-button'
    ) as NodeListOf<HTMLElement>
    expect((buttons[0] as any).disabled).toBe(true)
    buttons[1].click()
    await editor.updateComplete
    const saved = changed.mock.calls.at(-1)[0].detail.config
    expect(saved[kind === 'entity' ? 'entities' : 'footer']).toEqual([
      rows[1],
      rows[0],
    ])
    const move =
      kind === 'entity'
        ? editor._moveEntityRow.bind(editor)
        : editor._moveFooterRow.bind(editor)
    changed.mockClear()
    move(0, -1)
    move(1, 1)
    expect(changed).not.toHaveBeenCalled()
    editor.remove()
  }
)

test('debounce field identifies its milliseconds unit', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  expect(
    new SimpleThermostatEditor()._computeLabel({
      name: 'setpoint_debounce_ms',
    })
  ).toBe('Target debounce (ms)')
})

test('configured helpers remain editable without native mode attributes', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.hass = {
    performAction,
    states: {
      'climate.pool': {
        entity_id: 'climate.pool',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'] },
      },
    },
  }
  editor.setConfig({
    entity: 'climate.pool',
    control: { hvac: true, fan: { entity: 'select.speed' } },
  } as any)
  expect(schemaNames(buildSchema(editor.config, editor.hass))).toContain(
    'control.fan'
  )
  const updated = editor._applyFormChange({ 'control.hvac': false })
  expect(updated.control).toMatchObject({ fan: { entity: 'select.speed' } })
  expect(updated.control).not.toHaveProperty('hvac')
})

test('configured controls remain editable while the primary entity is missing', () => {
  const names = schemaNames(
    buildSchema(
      {
        entity: 'climate.pool',
        control: { fan: { entity: 'select.speed' }, hvac: true },
      } as any,
      { performAction, states: {} }
    )
  )
  expect(names).toEqual(expect.arrayContaining(['control.fan', 'control.hvac']))
})

test.each([false, { heat: 'mdi:fire', off: 'mdi:power' }])(
  'editing the header name preserves a non-string icon: %j',
  (icon) => {
    if (!customElements.get('simple-thermostat-editor-test')) {
      customElements.define(
        'simple-thermostat-editor-test',
        SimpleThermostatEditor
      )
    }
    const editor = new SimpleThermostatEditor()
    editor.setConfig({
      entity: 'climate.pool',
      header: {
        name: 'Before',
        icon,
        toggle: { entity: 'switch.power', name: false },
      },
    } as any)
    const updated = editor._applyFormChange({ name: 'After' })
    expect(updated.header).toEqual({
      name: 'After',
      icon,
      toggle: { entity: 'switch.power', name: false },
    })
  }
)

function schemaNames(schema: Array<Record<string, any>>): Array<string> {
  return schema
    .flatMap((item) => [
      item.name,
      ...(Array.isArray(item.schema) ? schemaNames(item.schema) : []),
    ])
    .filter(Boolean)
}

function sectionTitles(schema: Array<Record<string, any>>): Array<string> {
  return schema.map((item) => item.title).filter(Boolean)
}

function findSection(
  schema: Array<Record<string, any>>,
  title: string
): Record<string, any> {
  const section = schema.find((item) => item.title === title)
  if (!section) throw new Error(`Missing schema section: ${title}`)
  return section
}

test('fan editor does not show current value entity picker', () => {
  const names = schemaNames(
    buildSchema({ entity: 'fan.range_hood' } as any, {
      performAction,
      states: {
        'fan.range_hood': {
          entity_id: 'fan.range_hood',
          state: 'off',
          attributes: { percentage: 0, preset_modes: ['low', 'high'] },
        },
      },
    })
  )

  expect(names).not.toContain('current_value_entity')
})

test('visual editor exposes only simple card-owned action selectors', () => {
  const schema = buildSchema({ entity: 'climate.living_room' } as any, {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  })
  const names = schemaNames(schema)

  expect(names).toEqual(
    expect.arrayContaining([
      'tap_action.action',
      'hold_action.action',
      'double_tap_action.action',
      'enhanced_visuals',
    ])
  )
  expect(names).not.toContain('styles')
})

test('visual editor keeps common setup before advanced options', () => {
  const schema = buildSchema({ entity: 'climate.living_room' } as any, {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  })

  expect(sectionTitles(schema)).toEqual([
    'Card header',
    'Controls',
    'Target',
    'Extra entity rows',
    'Appearance',
    'Advanced',
  ])
})

test('target editor exposes optional setpoint locking and hold repeat', () => {
  const schema = buildSchema({ entity: 'climate.living_room' } as any, {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { temperature: 20 },
      },
    },
  })
  const targetNames = schemaNames([findSection(schema, 'Target')])

  expect(targetNames).toEqual(
    expect.arrayContaining([
      'disable_setpoint_change',
      'disable_setpoint_change_when_off',
      'setpoint_hold_repeat',
    ])
  )
})

test('advanced fields are grouped away from the common appearance workflow', () => {
  const schema = buildSchema({ entity: 'climate.living_room' } as any, {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  })
  const appearanceNames = schemaNames([findSection(schema, 'Appearance')])
  const advancedNames = schemaNames([findSection(schema, 'Advanced')])

  expect(appearanceNames).toEqual(
    expect.arrayContaining([
      'enhanced_visuals',
      'hide.temperature',
      'hide_current_value_when_off',
      'hide.state',
    ])
  )
  expect(appearanceNames).not.toEqual(
    expect.arrayContaining(['decimals', 'unit', 'fallback'])
  )
  expect(advancedNames).toEqual(
    expect.arrayContaining([
      'current_value_entity',
      'decimals',
      'unit',
      'fallback',
      'setpoint_debounce_ms',
      'label.temperature',
      'label.state',
      'label.setpoint',
      'layout.mode.names',
      'layout.mode.icons',
      'layout.mode.headings',
      'tap_action.action',
      'hold_action.action',
      'double_tap_action.action',
    ])
  )
})

test('fan editor only shows controls supported by the selected fan', () => {
  const names = schemaNames(
    buildSchema({ entity: 'fan.range_hood' } as any, {
      performAction,
      states: {
        'fan.range_hood': {
          entity_id: 'fan.range_hood',
          state: 'off',
          attributes: { preset_modes: ['low', 'high'] },
        },
      },
    })
  )

  expect(names).toEqual(
    expect.arrayContaining(['control.preset', 'control.state'])
  )
  expect(names).not.toEqual(
    expect.arrayContaining(['control.direction', 'control.oscillating'])
  )
})

test('editor preserves custom control order when changing enabled controls', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    control: {
      swing: {},
      fan: {},
      hvac: {},
    },
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'cool',
        attributes: {
          hvac_modes: ['off', 'cool'],
          preset_modes: ['eco'],
          fan_modes: ['auto'],
          swing_modes: ['off', 'both'],
        },
      },
    },
  } as any

  const updated = editor._applyFormChange({
    'control.preset': true,
  } as any)

  expect(Object.keys(updated.control as Record<string, unknown>)).toEqual([
    '_order',
    'swing',
    'fan',
    'hvac',
    'preset',
  ])
  expect((updated.control as Record<string, unknown>)._order).toEqual([
    'swing',
    'fan',
    'hvac',
    'preset',
  ])
})

test('editor materializes option order without inventing top-level control order', () => {
  const editor = new SimpleThermostatEditor()

  editor.setConfig({
    entity: 'climate.living_room',
    control: {
      fan: {
        auto: {},
        quiet: {},
        '1': {},
      },
      preset: {
        none: {},
        boost: {},
      },
    },
  } as any)

  expect(
    (editor.config.control as Record<string, unknown>)._order
  ).toBeUndefined()
  expect(
    (
      (editor.config.control as Record<string, any>).fan as Record<
        string,
        unknown
      >
    )._order
  ).toEqual(['1', 'auto', 'quiet'])
})

test('editor emits materialized option order as a saveable config change', async () => {
  const editor = new SimpleThermostatEditor()
  const configChanged = jest.fn()
  editor.addEventListener('config-changed', configChanged)

  editor.setConfig({
    entity: 'climate.living_room',
    control: {
      fan: {
        auto: {},
        quiet: {},
      },
      preset: {
        none: {},
        boost: {},
      },
    },
  } as any)

  await new Promise<void>((resolve) => queueMicrotask(() => resolve()))

  expect(configChanged).toHaveBeenCalledTimes(1)
  expect(configChanged.mock.calls[0][0].detail.config.control).toMatchObject({
    fan: { _order: ['auto', 'quiet'] },
    preset: { _order: ['none', 'boost'] },
  })
  expect(
    configChanged.mock.calls[0][0].detail.config.control._order
  ).toBeUndefined()
})

test('setpoint controls are hidden when the selected fan has no percentage support', () => {
  const names = schemaNames(
    buildSchema({ entity: 'fan.basic' } as any, {
      performAction,
      states: {
        'fan.basic': {
          entity_id: 'fan.basic',
          state: 'off',
          attributes: {},
        },
      },
    })
  )

  expect(names).not.toContain('hide_setpoint')
  expect(names).not.toContain('layout.step')
  expect(names).not.toContain('step_size')
})

test('target section exposes off-mode setpoint lock', () => {
  const schema = buildSchema({ entity: 'climate.living_room' } as any, {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'off',
        attributes: { hvac_modes: ['off', 'heat'], temperature: null },
      },
    },
  })

  expect(schemaNames([findSection(schema, 'Target')])).toContain(
    'disable_setpoint_change_when_off'
  )
  expect(schemaNames([findSection(schema, 'Target')])).toContain(
    'hide_setpoint_when_off'
  )
})

test('vane controls only show when the selected entity exposes vane attributes', () => {
  const baseHass = {
    performAction,
    states: {
      'climate.basic': {
        entity_id: 'climate.basic',
        state: 'cool',
        attributes: { hvac_modes: ['off', 'cool'] },
      },
      'climate.vanes': {
        entity_id: 'climate.vanes',
        state: 'cool',
        attributes: {
          hvac_modes: ['off', 'cool'],
          vane_horizontal_positions: ['left', 'right'],
          vane_vertical_positions: ['top', 'bottom'],
        },
      },
    },
  }

  expect(
    schemaNames(buildSchema({ entity: 'climate.basic' } as any, baseHass))
  ).not.toEqual(
    expect.arrayContaining(['control.vane_horizontal', 'control.vane_vertical'])
  )

  expect(
    schemaNames(buildSchema({ entity: 'climate.vanes' } as any, baseHass))
  ).toEqual(
    expect.arrayContaining(['control.vane_horizontal', 'control.vane_vertical'])
  )
})

test('extra entity row layout controls are prominent in their own section', () => {
  const hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  }

  const schema = buildSchema({ entity: 'climate.living_room' } as any, hass)

  expect(sectionTitles(schema)).toContain('Extra entity rows')
  expect(sectionTitles(schema)).not.toContain('Footer controls')
  expect(schemaNames([findSection(schema, 'Extra entity rows')])).toEqual(
    expect.arrayContaining([
      'layout.entities.type',
      'layout.entities.display',
      'layout.entities.labels',
      'layout.entities.separator',
      'layout.entities.alignment',
    ])
  )
})

test('extra entity display default stays clearable in editor form data', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({ entity: 'climate.living_room' } as any)

  expect(editor._buildFormData()['layout.entities.display']).toBe('')

  const updated = editor._applyFormChange({
    'layout.entities.display': 'auto',
  } as any)
  expect(updated.layout?.entities?.display).toBe('auto')

  editor.setConfig(updated)
  const cleared = editor._applyFormChange({
    'layout.entities.display': '',
  } as any)
  expect(cleared.layout?.entities?.display).toBeUndefined()
})

test('toggle icon control only shows after a header toggle entity is configured', () => {
  const hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  }

  expect(
    schemaNames(buildSchema({ entity: 'climate.living_room' } as any, hass))
  ).not.toContain('toggle.icon')

  expect(
    schemaNames(
      buildSchema(
        {
          entity: 'climate.living_room',
          header: { toggle: { entity: 'switch.living_room' } },
        } as any,
        hass
      )
    )
  ).toContain('toggle.icon')
})

test('enhanced visuals toggle stays off from a partial form update', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    header: { name: 'Living Room' },
    layout: {
      step: 'row',
      mode: { names: true, icons: true, headings: false },
    },
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  const updated = editor._applyFormChange({
    enhanced_visuals: false,
  } as any)

  expect(updated.enhanced_visuals).toBe(false)
  expect(updated.entity).toBe('climate.living_room')
  expect(updated.header).toEqual({ name: 'Living Room' })
  expect(updated.layout?.step).toBe('row')
})

test('extra entity row editor adds and updates common row fields', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  const configChanged = jest.fn()
  editor.addEventListener('config-changed', configChanged)
  editor.setConfig({ entity: 'climate.living_room' } as any)

  editor._addEntityRow()
  editor._updateEntityRow(0, 'entity', 'sensor.living_room_humidity')
  editor._updateEntityRow(0, 'name', 'Humidity')
  editor._updateEntityRow(0, 'icon', 'mdi:water-percent')
  editor._updateEntityRow(0, 'display', 'chip')
  editor._updateEntityRow(0, 'display', '')
  editor._updateEntityRow(0, 'display', 'chip')

  expect(editor.config.entities).toEqual([
    {
      entity: 'sensor.living_room_humidity',
      name: 'Humidity',
      icon: 'mdi:water-percent',
      display: 'chip',
    },
  ])
  expect(configChanged).toHaveBeenCalled()
})

test('extra entity row editor removes the config when the last row is removed', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    entities: [{ entity: 'sensor.living_room_humidity' }],
  } as any)

  editor._removeEntityRow(0)

  expect(editor.config.entities).toBeUndefined()
})

test('footer control editor adds and updates toggle rows', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  const configChanged = jest.fn()
  editor.addEventListener('config-changed', configChanged)
  editor.setConfig({ entity: 'climate.living_room' } as any)

  editor._addFooterRow()
  editor._updateFooterRow(0, 'entity', 'switch.gree_ac_health')
  editor._updateFooterRow(0, 'name', 'Health')
  editor._updateFooterRow(0, 'icon', 'mdi:shield-check')

  expect(editor.config.footer).toEqual([
    {
      entity: 'switch.gree_ac_health',
      name: 'Health',
      icon: 'mdi:shield-check',
    },
  ])
  expect(configChanged).toHaveBeenCalled()
})

test('footer control editor renders the name override field', async () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  document.body.innerHTML = ''
  const editor = new SimpleThermostatEditor()
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
      'switch.gree_ac_health': {
        entity_id: 'switch.gree_ac_health',
        state: 'off',
        attributes: { friendly_name: 'Health' },
      },
    },
  } as any
  editor.setConfig({
    entity: 'climate.living_room',
    footer: [{ entity: 'switch.gree_ac_health', name: 'Health' }],
  } as any)
  document.body.appendChild(editor)

  await editor.updateComplete

  const labels = Array.from(
    editor.shadowRoot?.querySelectorAll('ha-textfield') ?? []
  ).map((field) => field.getAttribute('label'))

  expect(labels).toContain('Name override')
})

test('footer control editor removes the config when the last row is removed', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    footer: [{ entity: 'switch.gree_ac_health' }],
  } as any)

  editor._removeFooterRow(0)

  expect(editor.config.footer).toBeUndefined()
})

test('editor suggests available entities registered to the same device', () => {
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    entities: [{ entity: 'sensor.already_added' }],
  } as any)
  editor.hass = {
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: {},
      },
      'sensor.room_humidity': {
        entity_id: 'sensor.room_humidity',
        state: '45',
        attributes: { friendly_name: 'Room Humidity' },
      },
      'sensor.already_added': {
        entity_id: 'sensor.already_added',
        state: '20',
        attributes: {},
      },
      'sensor.other_device': {
        entity_id: 'sensor.other_device',
        state: '10',
        attributes: {},
      },
    },
    entities: {
      'climate.living_room': { device_id: 'device-1' },
      'sensor.room_humidity': { device_id: 'device-1' },
      'sensor.already_added': { device_id: 'device-1' },
      'sensor.disabled': { device_id: 'device-1', disabled_by: 'user' },
      'sensor.other_device': { device_id: 'device-2' },
    },
  } as any

  expect(editor._getRelatedEntitySuggestions()).toEqual([
    'sensor.room_humidity',
  ])
})

test('adding a related entity suggestion is explicit and preserves existing rows', () => {
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    entities: [{ entity: 'sensor.existing' }],
  } as any)

  editor._addSuggestedEntity('sensor.room_humidity')

  expect(editor.config.entities).toEqual([
    { entity: 'sensor.existing' },
    { entity: 'sensor.room_humidity' },
  ])
})

test('related entity suggestions are rendered as explicit add buttons', async () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({ entity: 'climate.living_room' } as any)
  editor.hass = {
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: {},
      },
      'sensor.room_humidity': {
        entity_id: 'sensor.room_humidity',
        state: '45',
        attributes: { friendly_name: 'Room Humidity' },
      },
    },
    entities: {
      'climate.living_room': { device_id: 'device-1' },
      'sensor.room_humidity': { device_id: 'device-1' },
    },
  } as any
  document.body.appendChild(editor)

  await editor.updateComplete

  expect(editor.shadowRoot?.textContent).toContain('Add Room Humidity')
})

test('editor updates its local form data when enhanced visuals changes', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  const configChanged = jest.fn()
  editor.addEventListener('config-changed', configChanged)
  editor.setConfig({
    entity: 'climate.living_room',
    header: { name: 'Living Room' },
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  editor._valueChanged({
    detail: { value: { enhanced_visuals: false } },
  } as CustomEvent)

  expect(editor.config.enhanced_visuals).toBe(false)
  expect(editor.config.layout?.step).toBeUndefined()
  expect(editor._buildFormData().enhanced_visuals).toBe(false)
  expect(editor._buildFormData()['layout.step']).toBe('auto')
  expect(configChanged).toHaveBeenCalledWith(
    expect.objectContaining({
      detail: expect.objectContaining({
        config: expect.objectContaining({ enhanced_visuals: false }),
      }),
    })
  )
})

test('enhanced visuals preserves the automatic step choice when never explicit', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    header: { name: 'Living Room' },
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  editor.config = editor._applyFormChange({ enhanced_visuals: false } as any)
  expect(editor.config.layout?.step).toBeUndefined()
  expect(editor._buildFormData()['layout.step']).toBe('auto')

  editor.config = editor._applyFormChange({ enhanced_visuals: true } as any)
  expect(editor.config.enhanced_visuals).toBe(true)
  expect(editor.config.layout?.step).toBeUndefined()
  expect(editor._buildFormData()['layout.step']).toBe('auto')
})

test('target controls save both manual layouts, automatic, and label visibility', () => {
  const editor = new SimpleThermostatEditor()
  editor.setConfig({ entity: 'climate.living_room', header: false })
  expect(editor._buildFormData()['layout.step']).toBe('auto')
  expect(editor._buildFormData()['hide.setpoint_label']).toBe(true)
  const combined = editor._applyFormChange({
    enhanced_visuals: false,
    'layout.step': 'row',
  } as any)
  expect(combined.enhanced_visuals).toBe(false)
  expect(combined.layout?.step).toBe('row')

  for (const step of ['row', 'column', 'auto']) {
    editor.config = editor._applyFormChange({ 'layout.step': step } as any)
    expect(editor.config.layout?.step).toBe(step)
    expect(editor._buildFormData()['layout.step']).toBe(step)
  }
  editor.config = editor._applyFormChange({ 'hide.setpoint_label': false } as any)
  expect(editor.config.hide?.setpoint_label).toBe(false)
  expect(editor._buildFormData()['hide.setpoint_label']).toBe(false)
})

test('enhanced visuals toggle does not save unrelated displayed defaults', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  const updated = editor._applyFormChange({ enhanced_visuals: false } as any)

  expect(updated).toEqual({
    entity: 'climate.living_room',
    enhanced_visuals: false,
  })
})

test('enhanced visuals toggle ignores full-form step default changes', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  const offForm = {
    ...editor._buildFormData(),
    enhanced_visuals: false,
  }
  const offConfig = editor._applyFormChange(offForm as any)
  expect(offConfig).toEqual({
    entity: 'climate.living_room',
    enhanced_visuals: false,
  })

  editor.config = offConfig
  const onForm = {
    ...editor._buildFormData(),
    enhanced_visuals: true,
  }
  const onConfig = editor._applyFormChange(onForm as any)
  expect(onConfig).toEqual({
    entity: 'climate.living_room',
    enhanced_visuals: true,
  })
})

test('enhanced visuals toggle preserves explicit step layout', () => {
  if (!customElements.get('simple-thermostat-editor-test')) {
    customElements.define(
      'simple-thermostat-editor-test',
      SimpleThermostatEditor
    )
  }
  const editor = new SimpleThermostatEditor()
  editor.setConfig({
    entity: 'climate.living_room',
    layout: { step: 'row' },
  } as any)
  editor.hass = {
    performAction,
    states: {
      'climate.living_room': {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 20 },
      },
    },
  } as any

  const updated = editor._applyFormChange({
    ...editor._buildFormData(),
    enhanced_visuals: false,
    'layout.step': 'row',
  } as any)

  expect(updated.layout?.step).toBe('row')
  expect(updated.enhanced_visuals).toBe(false)
})
