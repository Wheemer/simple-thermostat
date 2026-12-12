import { LitElement, html, nothing } from 'lit'
import { property } from 'lit/decorators.js'
import { name as CARD_NAME } from '../package.json'

import { getAdapter, EntityAdapter } from './adapters'
import isEqual from './isEqual'
import styles from './styles.css'
import sortHvacModes from './sortHvacModes'
import sortFanModes from './sortFanModes'
import getFanModeIcon from './fanModeIcon'

import formatNumber from './formatNumber'
import fireEvent from './fireEvent'
import renderHeader from './components/header'
import { isEntityAvailable } from './entityAvailability'
import renderEntities from './components/entities'
import renderModeType from './components/modeType'
import renderFooter from './components/footer'
import { callEntityAction, getEntityAction } from './entityAction'
import normalizeConfig from './config/normalize'

import parseHeader, {
  getModeIcon,
  getModeName,
  HeaderData,
} from './config/header'
import parseSetpoints from './config/setpoints'
import parseService, { Service } from './config/service'

import { CardConfig, ModeValue, ModeControlObject, MODES } from './config/card'

import {
  ControlMode,
  LooseObject,
  Entity,
  HASS,
  HVAC_MODES,
  FooterToggle,
} from './types'

const SETPOINT_DEBOUNCE_TIMEOUT = 500
const STEP_SIZE = 0.5
const DECIMALS = 1
const UPDATING_TIMEOUT = 10000
const MISSING_ENTITY_GRACE_MS = 5000
const SETPOINT_REPEAT_DELAY_MS = 500
const SETPOINT_REPEAT_INTERVAL_MS = 250
const MAX_DECIMALS = 100

const SETPOINT_SIBLING: Record<string, { field: string; caps: 'min' | 'max' }> =
  {
    target_temp_low: { field: 'target_temp_high', caps: 'max' },
    target_temp_high: { field: 'target_temp_low', caps: 'min' },
  }

type PendingSetpointUpdate = {
  entity: string
  service: Service
  values: Values
}

const MODE_TYPES: Array<string> = Object.values(MODES)

const ICONS = {
  UP: 'hass:chevron-up',
  DOWN: 'hass:chevron-down',
  PLUS: 'mdi:plus',
  MINUS: 'mdi:minus',
}

const DEFAULT_HIDE = {
  temperature: false,
  state: false,
}

const CONTROL_ORDER = [
  MODES.PRESET,
  MODES.FAN,
  MODES.HVAC,
  MODES.SWING,
  MODES.SWING_HORIZONTAL,
  MODES.SWING_VERTICAL,
  MODES.VANE_HORIZONTAL,
  MODES.VANE_VERTICAL,
  MODES.DIRECTION,
  MODES.OSCILLATING,
  MODES.STATE,
]
const CONTROL_METADATA_KEYS = ['entity', 'hide_when_off', 'hide_off_when_off']

function normalizeDecimals(value: unknown, fallback = DECIMALS) {
  if (value === null || value === '' || typeof value === 'boolean') {
    return fallback
  }
  const decimals = Number(value)
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS
    ? decimals
    : fallback
}

function haveSameFields(left: Values, right: Values) {
  const leftFields = Object.keys(left).sort()
  const rightFields = Object.keys(right).sort()
  return (
    leftFields.length === rightFields.length &&
    leftFields.every((field, index) => field === rightFields[index])
  )
}

function clampSetpoint(value: number, min: number | null, max: number | null) {
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value))
}

function withoutNullSetpoints(values: Values) {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([, value]) => value !== null && typeof value !== 'undefined'
    )
  ) as Values
}

function getConfiguredEntities(config: CardConfig) {
  return config.entities ?? []
}

function getConfiguredFooter(config: CardConfig) {
  return Array.isArray(config.footer) ? config.footer : []
}

function shouldShowModeControl(
  type: string,
  modeOption: string | boolean,
  config: Partial<ModeControlObject>
) {
  const modeKey = String(modeOption)
  const configuredMode = getConfiguredModeValue(modeKey, config)

  if (isModeValue(configuredMode)) {
    return configuredMode.include !== false
  }

  const hasExplicitConfig = Object.keys(config).some(
    (key) => !key.startsWith('_') && !CONTROL_METADATA_KEYS.includes(key)
  )
  const hideUnlistedModes = type === MODES.PRESET

  return configuredMode ?? !(hideUnlistedModes && hasExplicitConfig)
}

function normalizeModeConfigKey(value: string) {
  return value.toLowerCase().replace(/\s+/g, '_')
}

function getConfiguredModeValue(
  modeKey: string,
  specification: Partial<ModeControlObject>
) {
  const normalizedModeKey = normalizeModeConfigKey(modeKey)
  const exactValue = specification[modeKey]

  if (typeof exactValue !== 'undefined') return exactValue
  if (typeof specification[normalizedModeKey] !== 'undefined') {
    return specification[normalizedModeKey]
  }

  const matchingEntry = Object.entries(specification).find(
    ([key]) =>
      !key.startsWith('_') &&
      !CONTROL_METADATA_KEYS.includes(key) &&
      normalizeModeConfigKey(key) === normalizedModeKey
  )

  return matchingEntry?.[1]
}

function isModeValue(value: unknown): value is ModeValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function getOrderedModeOptions(
  modeOptions: Array<string | boolean>,
  specification: Partial<ModeControlObject>
) {
  const configuredKeys = Array.isArray(specification._order)
    ? specification._order.map(String)
    : Object.keys(specification).filter(
        (key) => !key.startsWith('_') && !CONTROL_METADATA_KEYS.includes(key)
      )
  if (configuredKeys.length === 0) return modeOptions

  const optionsByKey = new Map<string, string | boolean>()
  modeOptions.forEach((modeOption) => {
    optionsByKey.set(normalizeModeConfigKey(String(modeOption)), modeOption)
  })

  const usedKeys = new Set<string>()
  const orderedOptions: Array<string | boolean> = []

  configuredKeys.forEach((key) => {
    const normalizedKey = normalizeModeConfigKey(key)
    if (!optionsByKey.has(normalizedKey) || usedKeys.has(normalizedKey)) return

    orderedOptions.push(optionsByKey.get(normalizedKey))
    usedKeys.add(normalizedKey)
  })

  modeOptions.forEach((modeOption) => {
    const normalizedKey = normalizeModeConfigKey(String(modeOption))
    if (usedKeys.has(normalizedKey)) return

    orderedOptions.push(modeOption)
    usedKeys.add(normalizedKey)
  })

  return orderedOptions
}

function getModeList(
  type: string,
  attributes: LooseObject,
  adapter,
  specification: Partial<ModeControlObject> = {}
) {
  let modeOptions = attributes[adapter.getModeAttribute(type)]
  if (type === MODES.STATE) {
    modeOptions = ['off', 'on']
  } else if (type === MODES.DIRECTION && attributes.direction) {
    modeOptions = ['forward', 'reverse']
  } else if (
    type === MODES.OSCILLATING &&
    typeof attributes.oscillating === 'boolean'
  ) {
    modeOptions = [false, true]
  }
  if (!Array.isArray(modeOptions)) {
    return []
  }

  return getOrderedModeOptions(modeOptions, specification)
    .filter((modeOption) =>
      shouldShowModeControl(type, modeOption, specification)
    )
    .map((modeOption) => {
      const modeKey = String(modeOption)
      const configuredMode = getConfiguredModeValue(modeKey, specification)
      const values: ModeValue = isModeValue(configuredMode)
        ? configuredMode
        : {}
      const { name: configuredName, ...modeValues } = values
      const hideWhenOff =
        values.hide_when_off === true ||
        (specification.hide_off_when_off === true &&
          normalizeModeConfigKey(modeKey) === 'off')
      const name: string | false =
        configuredName === false
          ? false
          : typeof configuredName === 'string'
            ? configuredName
            : getModeName(modeKey)

      return {
        ...modeValues,
        hide_when_off: hideWhenOff || undefined,
        icon:
          values.icon ??
          (type === MODES.FAN
            ? getFanModeIcon(modeKey, modeOptions)
            : undefined) ??
          getModeIcon(modeKey),
        iconConfigured: typeof values.icon !== 'undefined',
        nameConfigured: typeof configuredName !== 'undefined',
        value: modeKey,
        name,
      }
    })
}

function isSelectModeEntity(stateObj: LooseObject | undefined): boolean {
  return (
    typeof stateObj?.entity_id === 'string' &&
    stateObj.entity_id.startsWith('select.') &&
    Array.isArray(stateObj.attributes?.options)
  )
}

function getModeListFromSelect(
  stateObj: LooseObject,
  specification: Partial<ModeControlObject> = {}
) {
  const modeOptions = stateObj.attributes.options as Array<string | boolean>

  return getOrderedModeOptions(modeOptions, specification)
    .filter((modeOption) =>
      shouldShowModeControl('select', modeOption, specification)
    )
    .map((modeOption) => {
      const modeKey = String(modeOption)
      const configuredMode = getConfiguredModeValue(modeKey, specification)
      const values: ModeValue = isModeValue(configuredMode)
        ? configuredMode
        : {}
      const { name: configuredName, ...modeValues } = values
      const hideWhenOff =
        values.hide_when_off === true ||
        (specification.hide_off_when_off === true &&
          normalizeModeConfigKey(modeKey) === 'off')
      const name: string | false =
        configuredName === false
          ? false
          : typeof configuredName === 'string'
            ? configuredName
            : getModeName(modeKey)

      return {
        ...modeValues,
        hide_when_off: hideWhenOff || undefined,
        icon: values.icon ?? getModeIcon(modeKey),
        iconConfigured: typeof values.icon !== 'undefined',
        nameConfigured: typeof configuredName !== 'undefined',
        value: modeKey,
        name,
      }
    })
}

function getCardStyle(entityDomain: string, attributes: LooseObject) {
  if (entityDomain !== 'fan') return ''

  const percentage = Number(attributes?.percentage)
  if (Number.isNaN(percentage)) return ''

  const normalizedPercentage = Math.min(Math.max(percentage, 0), 100)
  const fanSpinDuration = Math.max(
    0.9,
    3.2 - (normalizedPercentage / 100) * 2.1
  )

  return `--st-fan-spin-duration: ${fanSpinDuration.toFixed(2)}s;`
}

function getEmbeddedCardModStyle(cardMod: unknown) {
  const style = (cardMod as LooseObject | undefined)?.style
  // Keep static CSS scoped as written; card_mod owns templates and shadow traversal.
  const css =
    typeof style === 'string'
      ? style
      : style && typeof style === 'object'
        ? Object.entries(style)
            .flatMap(([selector, rules]) => {
              if (typeof rules !== 'string') return []
              if (selector === '.') return [rules]
              if (selector === 'ha-card') return [`ha-card { ${rules} }`]
              return []
            })
            .join('\n')
        : ''
  return css.includes('{{') || css.includes('{%') ? '' : css
}

function supportsModeType(
  type: string,
  entityDomain: string,
  attributes: LooseObject,
  adapter: EntityAdapter
) {
  return (
    MODE_TYPES.includes(type) &&
    (type === MODES.STATE
      ? entityDomain === 'fan' || entityDomain === 'humidifier'
      : typeof attributes[adapter.getModeAttribute(type)] !== 'undefined')
  )
}

function buildBasicControlModes(
  items: Array<string>,
  entityDomain: string,
  attributes: LooseObject,
  adapter: EntityAdapter
) {
  return items
    .filter((type) => supportsModeType(type, entityDomain, attributes, adapter))
    .map((type: string) => ({
      type,
      hide_when_off: false,
      list: getModeList(type, attributes, adapter),
    }))
}

function buildConfiguredControlModes(
  config: CardConfig,
  entityDomain: string,
  attributes: LooseObject,
  adapter: EntityAdapter,
  hass?: HASS
): Array<Partial<ControlMode>> {
  if (config.control === false) return []

  if (Array.isArray(config.control)) {
    return buildBasicControlModes(
      config.control,
      entityDomain,
      attributes,
      adapter
    )
  }

  if (config.control && typeof config.control === 'object') {
    const controlConfig = config.control
    const configuredEntries = Object.entries(config.control).filter(
      ([type]) => !type.startsWith('_')
    )
    const configuredOrder = Array.isArray(controlConfig._order)
      ? controlConfig._order.map(String)
      : undefined
    const orderedTypes = configuredOrder
      ? [
          ...configuredOrder.filter((type) =>
            configuredEntries.some(([entryType]) => entryType === type)
          ),
          ...configuredEntries
            .map(([type]) => type)
            .filter((type) => !configuredOrder.includes(type)),
        ]
      : configuredEntries.map(([type]) => type)
    const entries = orderedTypes.map(
      (type) =>
        [type, controlConfig[type] as ModeControlObject | true | false] as [
          string,
          ModeControlObject | true | false,
        ]
    )
    if (entries.length > 0) {
      return entries
        .filter(([, definition]) => definition !== false)
        .filter(([type, definition]) => {
          const controlEntity =
            definition === true || definition === false
              ? undefined
              : definition.entity
          return (
            !!controlEntity ||
            supportsModeType(type, entityDomain, attributes, adapter)
          )
        })
        .map(([type, definition]: [string, ModeControlObject | true]) => {
          const {
            _name,
            _hide_when_off,
            hide_when_off,
            hide_off_when_off,
            _icons,
            _heading,
            entity: controlEntity,
            ...controlField
          } = definition === true ? {} : definition
          const selectState = controlEntity
            ? hass?.states?.[controlEntity]
            : undefined
          const useSelectEntity = isSelectModeEntity(selectState)
          const modeSpecification = {
            ...controlField,
            ...(hide_off_when_off === true ? { hide_off_when_off } : {}),
          }

          return {
            type,
            entity: controlEntity,
            hide_when_off: hide_when_off ?? _hide_when_off,
            icons: _icons,
            heading: _heading,
            name: _name,
            preserve_option_order: Object.keys(controlField).length > 0,
            list: controlEntity
              ? useSelectEntity &&
                !['unknown', 'unavailable'].includes(String(selectState.state))
                ? getModeListFromSelect(selectState, modeSpecification)
                : []
              : getModeList(type, attributes, adapter, modeSpecification),
          }
        })
    }
  }

  return buildBasicControlModes(
    adapter.getDefaultControl(),
    entityDomain,
    attributes,
    adapter
  )
}

function removeOffFromSecondaryModes(
  controlModes: Array<Partial<ControlMode>>
) {
  if (!controlModes.some(({ type }) => type === MODES.STATE)) {
    return controlModes
  }

  return controlModes.map((mode) =>
    mode.type && mode.type !== MODES.STATE
      ? {
          ...mode,
          list: mode.list?.filter(({ value }) => value !== 'off') ?? [],
        }
      : mode
  )
}

function sortControlModes(
  controlModes: Array<Partial<ControlMode>>,
  entityDomain: string
) {
  if (entityDomain !== 'fan' && entityDomain !== 'climate') return controlModes

  const getControlOrder = (type: string) => {
    const index = CONTROL_ORDER.indexOf(type as MODES)
    return index === -1 ? CONTROL_ORDER.length : index
  }

  return [...controlModes].sort(
    (a, b) => getControlOrder(a.type) - getControlOrder(b.type)
  )
}

function shouldPreserveConfiguredControlOrder(control: CardConfig['control']) {
  if (Array.isArray(control)) return true
  if (!control || typeof control !== 'object') return false

  return (
    Array.isArray(control._order) ||
    Object.keys(control).some((key) => !key.startsWith('_'))
  )
}

interface Values {
  [key: string]: number | string | null
}

interface SetpointRenderOptions {
  field: string
  value: number | string | null
  minValue: number | null
  maxValue: number | null
  unit: string | boolean
  row: boolean
  stepLayout: string
  isOff: boolean
  disableSteppers: boolean
}

export default class SimpleThermostat extends LitElement {
  static override get styles() {
    return styles
  }

  @property()
  config: CardConfig
  @property()
  header: false | HeaderData
  @property()
  service: Service
  @property()
  modes: Array<ControlMode> = []
  _hass: HASS = {}
  @property()
  entity: LooseObject
  @property()
  entities: Array<Entity> = []
  @property()
  footer: Array<FooterToggle> = []
  @property()
  showEntities: boolean = true
  @property()
  name: string | false = ''
  stepSize = STEP_SIZE
  @property({
    type: Object,
  })
  _values: Values = {}
  @property()
  _updatingValues: boolean = false
  @property()
  _hide = DEFAULT_HIDE
  _updatingValuesTimeout: ReturnType<typeof setTimeout> | null = null
  _holdTimer: ReturnType<typeof setTimeout> | null = null
  _holdFired = false
  _clickCount = 0
  _clickTimer: ReturnType<typeof setTimeout> | null = null
  _setpointUpdateTimer: ReturnType<typeof setTimeout> | null = null
  _pendingSetpointUpdate: PendingSetpointUpdate | null = null
  _missingEntityTimer: ReturnType<typeof setTimeout> | null = null
  _stepRepeatDelayTimer: ReturnType<typeof setTimeout> | null = null
  _stepRepeatIntervalTimer: ReturnType<typeof setInterval> | null = null
  _stepRepeatFired = false
  static HOLD_MS = 500
  static DOUBLE_TAP_MS = 250

  _setpointDebounce = SETPOINT_DEBOUNCE_TIMEOUT

  _sendSetpointValues(update: PendingSetpointUpdate) {
    if (!isEntityAvailable(this._hass?.states?.[update.entity])) return
    const { domain, service, data = {} } = update.service
    this._callAction(`${domain}.${service}`, {
      entity_id: update.entity,
      ...data,
      ...update.values,
    })
  }

  _flushPendingSetpointValues() {
    if (this._setpointUpdateTimer) {
      clearTimeout(this._setpointUpdateTimer)
      this._setpointUpdateTimer = null
    }

    const pendingUpdate = this._pendingSetpointUpdate
    this._pendingSetpointUpdate = null
    if (pendingUpdate) this._sendSetpointValues(pendingUpdate)
  }

  _cancelPendingSetpointValues() {
    if (this._setpointUpdateTimer) {
      clearTimeout(this._setpointUpdateTimer)
      this._setpointUpdateTimer = null
    }
    this._pendingSetpointUpdate = null
  }

  _scheduleSetpointValues(values: Values) {
    const wait = this._setpointDebounce
    const payload = withoutNullSetpoints(values)
    if (Object.keys(payload).length === 0) return

    if (wait <= 0) {
      this._sendSetpointValues({
        entity: this.config.entity,
        service: this.service,
        values: payload,
      })
      return
    }

    this._pendingSetpointUpdate = {
      entity: this.config.entity,
      service: this.service,
      values: payload,
    }
    if (this._setpointUpdateTimer) {
      clearTimeout(this._setpointUpdateTimer)
    }
    this._setpointUpdateTimer = setTimeout(() => {
      const pendingUpdate = this._pendingSetpointUpdate
      this._setpointUpdateTimer = null
      this._pendingSetpointUpdate = null
      if (pendingUpdate) this._sendSetpointValues(pendingUpdate)
    }, wait)
  }

  _getSetpointDebounce(config: CardConfig) {
    const value = Number(
      config?.setpoint_debounce_ms ?? SETPOINT_DEBOUNCE_TIMEOUT
    )
    return Number.isFinite(value) && value >= 0
      ? value
      : SETPOINT_DEBOUNCE_TIMEOUT
  }

  _callAction(action: string, data: object) {
    let result: void | Promise<unknown>
    if (typeof this._hass.performAction === 'function') {
      result = this._hass.performAction({ action, data })
    } else if (typeof this._hass.callService === 'function') {
      const [domain, service] = action.split('.')
      result = this._hass.callService(domain, service, data)
    }

    if (result && typeof result.catch === 'function') {
      result.catch((error: unknown) => {
        console.error(`simple-thermostat: ${action} failed`, error)
      })
    }
  }

  static getConfigElement() {
    return window.document.createElement(`${CARD_NAME}-editor`)
  }

  static getStubConfig(hass) {
    const entity = Object.keys(hass.states ?? {}).find(
      (id) =>
        id.startsWith('climate.') ||
        id.startsWith('fan.') ||
        id.startsWith('humidifier.')
    )
    return { entity: entity ?? '' }
  }

  setConfig(config: CardConfig) {
    if (!config?.entity || typeof config.entity !== 'string') {
      throw new Error('Simple Thermostat requires an entity')
    }

    this._flushPendingSetpointValues()
    const previousEntity = this.config?.entity
    this._clearMissingEntityTimer()
    this.config = normalizeConfig({
      decimals: DECIMALS,
      ...config,
    })
    this.config.decimals = normalizeDecimals(this.config.decimals)
    const setpointDebounce = this._getSetpointDebounce(this.config)
    if (setpointDebounce !== this._setpointDebounce) {
      this._setpointDebounce = setpointDebounce
    }
    this.entities = []
    this.footer = []
    this.showEntities = true
    if (previousEntity && previousEntity !== this.config.entity) {
      this._clearOptimisticSetpointState()
    }
    this.toggleAttribute('embedded', this.config.embedded === true)
    if (this._hass?.states?.[this.config.entity]) {
      this.updateFromHass(this._hass)
    } else if (this._hass?.states) {
      this.entity = undefined
    }
  }

  _clearMissingEntityTimer() {
    if (!this._missingEntityTimer) return
    clearTimeout(this._missingEntityTimer)
    this._missingEntityTimer = null
  }

  _scheduleMissingEntity() {
    if (this._missingEntityTimer) return
    this._missingEntityTimer = setTimeout(() => {
      this._missingEntityTimer = null
      this.entity = undefined
    }, MISSING_ENTITY_GRACE_MS)
  }

  set hass(hass: HASS) {
    if (hass?.states) {
      this._hass = hass
    }

    if (!this.config?.entity) {
      return
    }

    if (!hass?.states) {
      return
    }

    const entity = hass.states[this.config.entity]
    if (!entity) {
      this._scheduleMissingEntity()
      return
    }

    this._clearMissingEntityTimer()
    this.updateFromHass(hass)
  }

  private _layoutObserver?: ResizeObserver
  private _automaticColumn?: boolean

  protected override updated() {
    this._measureAutomaticStepLayout()
  }

  private _measureAutomaticStepLayout() {
    const step = this.config?.layout?.step
    if ((step && step !== 'auto') || this.config?.enhanced_visuals === false) return
    const body = this.renderRoot.querySelector<HTMLElement>('.body')
    const targets = body?.querySelector<HTMLElement>('.setpoints')
    if (!body?.clientWidth || !targets) return

    const readings = body.querySelector('.entities')
    const wrappers = Array.from(targets.querySelectorAll('.current-wrapper'))
    const wasColumn = body.classList.contains('step-column')
    // Measure the horizontal layout synchronously and restore it before paint.
    if (wasColumn) {
      body.classList.replace('step-column', 'step-row')
      wrappers.forEach((wrapper) => wrapper.classList.replace('column', 'row'))
    }
    try {
      const targetBox = targets.getBoundingClientRect()
      const readingBox = readings?.getBoundingClientRect()
      const rtl = getComputedStyle(body).direction === 'rtl'
      const firstTop = wrappers[0]?.getBoundingClientRect().top
      const column =
        (!!readingBox?.width &&
          (rtl ? targetBox.right > readingBox.left + 1 : targetBox.left < readingBox.right - 1)) ||
        wrappers.some((wrapper) => {
          const box = wrapper.getBoundingClientRect()
          const value = wrapper.querySelector('.current--value')
          return box.top > firstTop + 1 || box.right > targetBox.right + 1 ||
            box.left < targetBox.left - 1 ||
            (!!value && value.scrollWidth > value.clientWidth + 1)
        })
      if (this._automaticColumn !== column) {
        this._automaticColumn = column
        this.requestUpdate()
      }
    } finally {
      if (wasColumn) {
        body.classList.replace('step-row', 'step-column')
        wrappers.forEach((wrapper) => wrapper.classList.replace('row', 'column'))
      }
    }
  }

  override disconnectedCallback() {
    this._layoutObserver?.disconnect()
    this._layoutObserver = undefined
    this._clearOptimisticSetpointState()

    if (this._holdTimer) {
      clearTimeout(this._holdTimer)
      this._holdTimer = null
    }

    if (this._clickTimer) {
      clearTimeout(this._clickTimer)
      this._clickTimer = null
    }

    this._clearMissingEntityTimer()
    this._stopSetpointRepeat()
    this._flushPendingSetpointValues()
    super.disconnectedCallback()
  }

  override connectedCallback() {
    super.connectedCallback()
    if (typeof ResizeObserver !== 'undefined' && !this._layoutObserver) {
      this._layoutObserver = new ResizeObserver(() => this._measureAutomaticStepLayout())
      this._layoutObserver.observe(this)
    }
    if (this.config?.entity && this._hass?.states?.[this.config.entity]) {
      this.updateFromHass(this._hass)
    }
  }

  updateFromHass(hass: HASS) {
    const entity = hass.states[this.config.entity]

    if (this.entity !== entity) {
      this.entity = entity
    }

    const adapter = getAdapter(this.config.entity)
    this.header = parseHeader(
      this.config.header,
      entity,
      hass,
      this.config.enhanced_visuals !== false
    )
    this.service = parseService(this.config?.service ?? false, adapter)

    const attributes = entity.attributes
    let values = parseSetpoints(
      this.config?.setpoints ?? null,
      attributes,
      adapter,
      entity.state
    )

    if (this._updatingValues && !haveSameFields(values, this._values)) {
      this._cancelPendingSetpointValues()
      this._clearOptimisticSetpointState()
      this._values = values
    } else if (this._updatingValues && isEqual(values, this._values)) {
      this._updatingValues = false
      if (this._updatingValuesTimeout) {
        clearTimeout(this._updatingValuesTimeout)
        this._updatingValuesTimeout = null
      }
    } else if (!this._updatingValues) {
      this._values = values
    }

    const entityDomain = this.config.entity.split('.')[0]
    const configuredControlModes = removeOffFromSecondaryModes(
      buildConfiguredControlModes(
        this.config,
        entityDomain,
        attributes,
        adapter,
        hass
      )
    )
    const controlModes = shouldPreserveConfiguredControlOrder(
      this.config.control
    )
      ? configuredControlModes
      : sortControlModes(configuredControlModes, entityDomain)

    this.modes = controlModes.map((values) => {
      const list = values.preserve_option_order
        ? values.list
        : values.type === MODES.HVAC
          ? sortHvacModes(values.list)
          : values.type === MODES.FAN
            ? sortFanModes(values.list)
            : values.list
      const mode =
        values.entity && hass.states?.[values.entity]
          ? hass.states[values.entity].state
          : values.type === MODES.HVAC || values.type === MODES.STATE
            ? entity.state
            : attributes[adapter.getModePayloadKey(values.type)]

      return { ...values, list, mode } as ControlMode
    })

    const { step: rangeStep } = adapter.getRange(attributes)
    this.stepSize = Number(this.config.step_size ?? rangeStep ?? STEP_SIZE)

    this._hide = { ...DEFAULT_HIDE, ...(this.config.hide ?? {}) }

    const configuredEntities = getConfiguredEntities(this.config)

    if (configuredEntities === false) {
      this.showEntities = false
      this.entities = []
    } else if (configuredEntities) {
      this.showEntities = true
      this.entities = configuredEntities.map(
        ({
          name,
          entity,
          attribute,
          template,
          unit = '',
          decimals,
          ...rest
        }) => {
          let state
          const names = [name]
          if (entity) {
            state = hass.states[entity]
            names.push(state?.attributes?.friendly_name)
          } else if (attribute && attribute in (this.entity.attributes ?? {})) {
            state = this.entity
            names.push(attribute)
          }
          names.push(entity)

          return {
            ...rest,
            name: names.find((n) => !!n),
            state,
            entity,
            attribute,
            template,
            unit,
            ...(typeof decimals !== 'undefined'
              ? {
                  decimals: normalizeDecimals(
                    decimals,
                    this.config.decimals ?? DECIMALS
                  ),
                }
              : {}),
          } as Entity
        }
      )
    } else {
      this.showEntities = true
      this.entities = []
    }

    this.footer = getConfiguredFooter(this.config)
      .map(({ entity, name, icon, hide_when_off }) => {
        const state = hass.states?.[entity]
        if (!state) return null

        return {
          entity,
          name,
          icon,
          hide_when_off,
          state,
        } as FooterToggle
      })
      .filter((toggle): toggle is FooterToggle => !!toggle)
  }

  localize = (label: string, prefix = '') => {
    const key = `${prefix}${label}`
    return this._hass.localize?.(key) || label
  }

  _localizeFirst(keys: Array<string>, fallback: string) {
    for (const key of keys) {
      const translated = this._hass.localize?.(key)
      if (translated && translated !== key) return translated
    }
    return fallback
  }

  _getSetpointLabel(field: string) {
    return (
      this.config.label?.setpoint ??
      this._hass.localize?.(
        `ui.card.${getAdapter(this.config.entity).getLocalizationDomain()}.target`
      ) ??
      this._hass.localize?.('ui.card.climate.target_temperature') ??
      this.localize(field, 'state_attributes.climate.')
    )
  }

  override render({ _hide, _values, _updatingValues, config, entity } = this) {
    if (!config) {
      return html`<ha-card class="loading"></ha-card>`
    }

    const warnings = []
    this.modes
      .filter((mode) => mode.entity && mode.list.length === 0)
      .forEach((mode) => {
        warnings.push(
          html`<ha-alert alert-type="warning"
            >Control entity unavailable or without options:
            ${mode.entity}</ha-alert
          >`
        )
      })
    if (!entity && !this._hass?.states) {
      return html`<ha-card
        class="loading ${
          config.enhanced_visuals === false ? 'standard-visuals' : ''
        }"
      ></ha-card>`
    }

    if (!entity) {
      return html`
        <ha-card
          class="missing-entity ${
            config.enhanced_visuals === false ? 'standard-visuals' : ''
          }"
        >
          <ha-alert alert-type="error">
            Entity not available: ${config.entity}
          </ha-alert>
        </ha-card>
      `
    }

    const adapter = getAdapter(config.entity)
    const action = getEntityAction(entity)
    const { min: minValue, max: maxValue } = adapter.getRange(entity.attributes)
    const unit = this.getUnit()
    const entityDomain = config.entity.split('.')[0]
    const setpointCount = this.areSetpointsHidden()
      ? 0
      : Object.keys(_values).length
    const requestedStepLayout = this.config?.layout?.step
    const configuredStepLayout =
      requestedStepLayout === 'auto' ? undefined : requestedStepLayout
    const dualWithReadings = this.showEntities && setpointCount > 1
    const narrowSetpoints = this._automaticColumn ?? dualWithReadings
    const stepLayout =
      configuredStepLayout ??
      (this.config.enhanced_visuals === false || narrowSetpoints
        ? 'column'
        : 'row')
    const row = stepLayout === 'row'
    const isUnavailable = ['unavailable', 'unknown'].includes(entity.state)
    const safeClass = (value: unknown) =>
      typeof value === 'string' ? value.replace(/[^a-z0-9_-]/gi, '') : ''
    const classes = [
      !this.header && 'no-header',
      `domain-${safeClass(entityDomain)}`,
      `state-${safeClass(entity.state)}`,
      this.config.enhanced_visuals === false && 'standard-visuals',
      this.config.embedded === true && 'embedded',
      safeClass(action),
      isUnavailable && safeClass(entity.state),
    ].filter((cx) => !!cx)
    const bodyClasses = [
      'body',
      this.showEntities && 'has-entities',
      `step-${stepLayout}`,
      `setpoint-count-${setpointCount}`,
    ].filter((cx) => !!cx)
    const embedded = config.embedded === true
    const cardStyle = getCardStyle(entityDomain, entity.attributes)
    const embeddedStyle = embedded
      ? getEmbeddedCardModStyle((config as LooseObject).card_mod)
      : ''
    const entitiesHtml = this.showEntities
      ? renderEntities({
          _hide,
          unit,
          hass: this._hass,
          entity: this.entity,
          entities: this.entities,
          config: this.config,
          adapter,
          localize: this.localize,
          openEntityPopover: this.openEntityPopover,
        })
      : ''
    const headerHtml = embedded
      ? html`<div class="embedded-header-reserve" aria-hidden="true"></div>`
      : renderHeader({
          header: this.header,
          hass: this._hass,
          toggleEntityChanged: this.toggleEntityChanged,
          entity: this.entity,
          openEntityPopover: this.openEntityPopover,
        })
    return html`
      <ha-card class="${classes.join(' ')}" style=${cardStyle}>
        ${
          embeddedStyle
            ? html`<style>
                ${embeddedStyle}
              </style>`
            : nothing
        }
        ${
          config.styles
            ? html`<style>
                ${config.styles}
              </style>`
            : nothing
        }
        ${warnings} ${headerHtml}
        <section class="${bodyClasses.join(' ')}">
          ${entitiesHtml}
          ${
            setpointCount
              ? html`<div class="setpoints">
                  ${this.renderSetpoints({
                    values: _values,
                    minValue,
                    maxValue,
                    unit,
                    row,
                    stepLayout,
                    isOff: entity.state === HVAC_MODES.OFF,
                    disableSteppers:
                      !isEntityAvailable(entity) ||
                      this.config.disable_setpoint_change === true ||
                      (entityDomain === 'climate' &&
                        entity.state === HVAC_MODES.OFF &&
                        this.config.disable_setpoint_change_when_off === true),
                  })}
                </div>`
              : nothing
          }
        </section>

        ${
          this.modes.length
            ? html`
                <section class="controls">
                  ${this.modes.map((mode) =>
                    renderModeType({
                      state: entity.state,
                      entity,
                      hass: this._hass,
                      mode,
                      adapter,
                      localize: this.localize,
                      modeOptions: this.config?.layout?.mode ?? {},
                      setMode: this.setMode,
                    })
                  )}
                </section>
              `
            : nothing
        }
        ${renderFooter({
          toggles: this.footer,
          mainState: entity.state,
          toggleFooterEntity: this.toggleFooterEntity,
          openEntityPopover: this.openEntityPopover,
        })}
      </ha-card>
    `
  }

  toggleEntityChanged = (ev: Event, entityId?: string) => {
    if (!this.header || !entityId) return
    if (!isEntityAvailable(this._hass?.states?.[entityId])) return

    const el = ev.target as HTMLInputElement
    this._callAction(`homeassistant.turn_${el.checked ? 'on' : 'off'}`, {
      entity_id: entityId,
    })
  }

  toggleFooterEntity = (entityId: string, checked: boolean) => {
    if (!this._hass) return
    callEntityAction(this._hass, entityId, checked)
    fireEvent(this, 'haptic', 'light')
  }

  renderSetpoints({
    values,
    minValue,
    maxValue,
    unit,
    row,
    stepLayout,
    isOff,
    disableSteppers,
  }: {
    values: Values
    minValue: number | null
    maxValue: number | null
    unit: string | boolean
    row: boolean
    stepLayout: string
    isOff: boolean
    disableSteppers: boolean
  }) {
    if (
      this.config.hide_setpoint === true ||
      (this.config.hide_setpoint_when_off === true && isOff) ||
      (this.config.hide?.setpoint_when_off === true && isOff)
    ) {
      return nothing
    }

    return Object.entries(values).map(([field, value]) =>
      this.renderSetpointControl({
        field,
        value,
        minValue,
        maxValue,
        unit,
        row,
        stepLayout,
        isOff,
        disableSteppers,
      })
    )
  }

  areSetpointsHidden() {
    return (
      this.config.hide_setpoint === true ||
      ((this.config.hide_setpoint_when_off === true ||
        this.config.hide?.setpoint_when_off === true) &&
        this.entity?.state === HVAC_MODES.OFF)
    )
  }

  renderSetpointControl(options: SetpointRenderOptions) {
    const { row, stepLayout } = options
    const decreaseButton = this.renderSetpointStepper(options, 'decrease')
    const valueButton = this.renderSetpointValue(options)
    const increaseButton = this.renderSetpointStepper(options, 'increase')
    const label = this.renderSetpointLabel(options)

    return html`
      <div class="current-wrapper ${stepLayout}">
        ${
          row
            ? html`${decreaseButton}${valueButton}${increaseButton}`
            : html`${increaseButton}${valueButton}${decreaseButton}`
        }
        ${label}
      </div>
    `
  }

  renderSetpointLabel({ field }: SetpointRenderOptions) {
    if (this.config.hide?.setpoint_label !== false) return nothing

    const label = this._getSetpointLabel(field)

    return html`<div class="current--label">${label}</div>`
  }

  renderSetpointStepper(
    {
      field,
      value,
      minValue,
      maxValue,
      row,
      disableSteppers,
    }: SetpointRenderOptions,
    direction: 'increase' | 'decrease'
  ) {
    const bounds = this._setpointBounds(field, minValue, maxValue)
    const numericValue = Number(value)
    const hasNumericValue = !Number.isNaN(numericValue)
    const decreasing = direction === 'decrease'
    const disabled =
      disableSteppers ||
      (decreasing
        ? value === null ||
          (bounds.min !== null && hasNumericValue && numericValue <= bounds.min)
        : (value === null && bounds.min === null) ||
          (value !== null &&
            bounds.max !== null &&
            hasNumericValue &&
            numericValue >= bounds.max))
    const icon = decreasing
      ? row
        ? ICONS.MINUS
        : ICONS.DOWN
      : row
        ? ICONS.PLUS
        : ICONS.UP
    const actionLabel = this._localizeFirst(
      decreasing
        ? ['ui.common.decrease', 'ui.components.selectors.number.decrement']
        : ['ui.common.increase', 'ui.components.selectors.number.increment'],
      decreasing ? 'Decrease' : 'Increase'
    )

    return html`
      <button
        type="button"
        ?disabled=${disabled}
        class="thermostat-trigger ${direction}"
        aria-label=${`${actionLabel} ${this._getSetpointLabel(field)}`}
        @pointerdown=${(event: PointerEvent) =>
          this._startSetpointRepeat(
            event,
            field,
            decreasing ? -1 : 1,
            minValue,
            maxValue
          )}
        @pointerup=${this._stopSetpointRepeat}
        @pointercancel=${this._stopSetpointRepeat}
        @pointerleave=${this._stopSetpointRepeat}
        @click=${() => {
          if (this._stepRepeatFired) {
            this._stepRepeatFired = false
            return
          }
          this._stepSetpoint(field, decreasing ? -1 : 1, minValue, maxValue)
        }}
      >
        <ha-icon .icon=${icon}></ha-icon>
      </button>
    `
  }

  _setpointBounds(
    field: string,
    minValue: number | null,
    maxValue: number | null
  ) {
    const relation = SETPOINT_SIBLING[field]
    if (!relation) return { min: minValue, max: maxValue }

    const siblingValue = this._values[relation.field]
    if (siblingValue === null || typeof siblingValue === 'undefined') {
      return { min: minValue, max: maxValue }
    }
    const numericSibling = Number(siblingValue)
    if (!Number.isFinite(numericSibling)) return { min: minValue, max: maxValue }
    // An OFF sentinel outside the device range must not pin the other target.
    const sibling = clampSetpoint(numericSibling, minValue, maxValue)

    return relation.caps === 'max'
      ? {
          min: minValue,
          max: maxValue === null ? sibling : Math.min(maxValue, sibling),
        }
      : {
          min: minValue === null ? sibling : Math.max(minValue, sibling),
          max: maxValue,
        }
  }

  _stepSetpoint(
    field: string,
    direction: 1 | -1,
    minValue: number | null,
    maxValue: number | null
  ) {
    if (
      this.closest('[inert]') ||
      !isEntityAvailable(this._hass?.states?.[this.config.entity])
    )
      return false
    const { min, max } = this._setpointBounds(field, minValue, maxValue)
    if (min !== null && max !== null && min > max) return false
    const rawValue = this._values[field]

    if (rawValue === null || rawValue === undefined) {
      if (direction > 0 && min !== null) {
        this.setTemperature(0, field, min)
      }
      return false
    }

    const value = Number(rawValue)
    if (!Number.isFinite(value)) return false
    if (direction > 0 && max !== null && value >= max) return false
    if (direction < 0 && min !== null && value <= min) return false

    const requestedValue = value + direction * this.stepSize
    const boundedValue = clampSetpoint(requestedValue, min, max)
    this.setTemperature(0, field, boundedValue)
    return true
  }

  _startSetpointRepeat(
    event: PointerEvent,
    field: string,
    direction: 1 | -1,
    minValue: number | null,
    maxValue: number | null
  ) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    this._stepRepeatFired = false
    if (this.config.setpoint_hold_repeat !== true) return

    this._stopSetpointRepeat()
    this._stepRepeatDelayTimer = setTimeout(() => {
      this._stepRepeatDelayTimer = null
      this._stepRepeatFired = this._stepSetpoint(
        field,
        direction,
        minValue,
        maxValue
      )
      if (!this._stepRepeatFired) return

      this._stepRepeatIntervalTimer = setInterval(() => {
        if (!this._stepSetpoint(field, direction, minValue, maxValue)) {
          this._stopSetpointRepeat()
        }
      }, SETPOINT_REPEAT_INTERVAL_MS)
    }, SETPOINT_REPEAT_DELAY_MS)
  }

  _stopSetpointRepeat = () => {
    if (this._stepRepeatDelayTimer) {
      clearTimeout(this._stepRepeatDelayTimer)
      this._stepRepeatDelayTimer = null
    }
    if (this._stepRepeatIntervalTimer) {
      clearInterval(this._stepRepeatIntervalTimer)
      this._stepRepeatIntervalTimer = null
    }
  }

  _clearOptimisticSetpointState() {
    this._updatingValues = false
    if (this._updatingValuesTimeout) {
      clearTimeout(this._updatingValuesTimeout)
      this._updatingValuesTimeout = null
    }
  }

  renderSetpointValue({ field, value, unit, isOff }: SetpointRenderOptions) {
    const hasValue =
      ['string', 'number'].includes(typeof value) &&
      value !== '' &&
      value !== null
    const showUnit = unit !== false && hasValue
    const showOffFallback = isOff && !hasValue
    const displayValue = showOffFallback
      ? this._localizeFirst(
          [
            'component.climate.entity_component._.state.off',
            'component.climate.state._.off',
          ],
          'OFF'
        )
      : formatNumber(value, {
          ...this.config,
          locale: this._hass.locale,
        })
    const unitText = showUnit && typeof unit === 'string' ? unit : ''
    const unitSeparator = unitText === '%' ? '' : ' '
    const valueText =
      unitText && displayValue.endsWith(unitText)
        ? displayValue.slice(0, -unitText.length).trimEnd()
        : displayValue
    const displayWithUnit = unitText
      ? `${valueText}${unitSeparator}${unitText}`
      : displayValue

    return html`
      <h3
        @pointerdown=${this._onActionPointerDown}
        @pointerup=${this._onActionPointerUp}
        @pointercancel=${this._onActionPointerUp}
        @click=${this._onActionClick}
        @keydown=${this._onSetpointKeyDown}
        role="button"
        tabindex="0"
        aria-label=${`${field}: ${displayWithUnit}`}
        class=${[
          'current--value',
          showOffFallback && 'current--off',
          this._updatingValues && 'updating',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        ${valueText}${
          unitText
            ? html`${unitSeparator}<span class="current--unit"
                  >${unitText}</span
                >`
            : nothing
        }
      </h3>
    `
  }

  setTemperature(change: number, field: string, baseValue?: number) {
    const entity = this._hass?.states?.[this.config.entity]
    if (!isEntityAvailable(entity)) return
    this._updatingValues = true
    if (this._updatingValuesTimeout) {
      clearTimeout(this._updatingValuesTimeout)
    }
    this._updatingValuesTimeout = setTimeout(() => {
      this._updatingValues = false
      this._updatingValuesTimeout = null
      if (this._hass?.states?.[this.config.entity])
        this.updateFromHass(this._hass)
    }, UPDATING_TIMEOUT)
    const pendingValue =
      this._pendingSetpointUpdate?.entity === this.config.entity
        ? this._pendingSetpointUpdate.values[field]
        : undefined
    const previousValue = baseValue ?? pendingValue ?? this._values[field]
    const newValue = Number(previousValue) + change
    if (!Number.isFinite(newValue)) return
    const values = {
      ...this._values,
      // Trim floating-point arithmetic noise, not the user's setpoint precision.
      [field]: Number(newValue.toPrecision(15)),
    }
    const siblingField = SETPOINT_SIBLING[field]?.field
    const sibling = siblingField ? values[siblingField] : undefined
    if (siblingField && typeof sibling === 'number' && Number.isFinite(sibling)) {
      const { min, max } = getAdapter(this.config.entity).getRange(entity.attributes)
      values[siblingField] = clampSetpoint(sibling, min, max)
    }
    this._values = values
    this._scheduleSetpointValues(values)
  }

  setMode = (type: string, mode: string) => {
    if (type && mode) {
      const adapter = getAdapter(this.config.entity)
      const configuredMode = this.modes.find((entry) => entry.type === type)
      if (configuredMode?.entity) {
        const selected = this._hass.states?.[configuredMode.entity]
        if (
          !isSelectModeEntity(selected) ||
          ['unknown', 'unavailable'].includes(String(selected.state)) ||
          !selected.attributes.options.includes(mode)
        )
          return
        this._callAction('select.select_option', {
          entity_id: configuredMode.entity,
          option: mode,
        })
        fireEvent(this, 'haptic', 'light')
        return
      }
      if (!isEntityAvailable(this._hass?.states?.[this.config.entity])) return
      if (type === MODES.STATE) {
        this._callAction(`${adapter.getLocalizationDomain()}.turn_${mode}`, {
          entity_id: this.config.entity,
        })
        fireEvent(this, 'haptic', 'light')
        return
      }
      const value = adapter.transformModePayloadValue?.(type, mode) ?? mode
      this._callAction(
        `${adapter.getLocalizationDomain()}.${adapter.getModeService(type)}`,
        {
          entity_id: this.config.entity,
          [adapter.getModePayloadKey(type)]: value,
        }
      )
      fireEvent(this, 'haptic', 'light')
    } else {
      fireEvent(this, 'haptic', 'failure')
    }
  }

  openEntityPopover = (entityId = null) => {
    fireEvent(this, 'hass-more-info', {
      entityId: entityId || this.config.entity,
    })
  }

  _onActionPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    this._holdFired = false
    if (this._holdTimer) clearTimeout(this._holdTimer)
    this._holdTimer = setTimeout(() => {
      this._holdFired = true
      this._holdTimer = null
      this._dispatchAction('hold')
    }, SimpleThermostat.HOLD_MS)
  }

  _onActionPointerUp = () => {
    if (this._holdTimer) {
      clearTimeout(this._holdTimer)
      this._holdTimer = null
    }
  }

  _onActionClick = (e: MouseEvent) => {
    e.preventDefault()
    if (this._holdFired) {
      this._holdFired = false
      return
    }
    this._clickCount += 1
    if (this._clickCount === 1) {
      if (this._clickTimer) clearTimeout(this._clickTimer)
      this._clickTimer = setTimeout(() => {
        this._clickCount = 0
        this._clickTimer = null
        this._dispatchSetpointTap()
      }, SimpleThermostat.DOUBLE_TAP_MS)
    } else {
      if (this._clickTimer) clearTimeout(this._clickTimer)
      this._clickTimer = null
      this._clickCount = 0
      this._dispatchAction('double_tap')
    }
  }

  _onSetpointKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      this._dispatchSetpointTap()
    }
  }

  _dispatchSetpointTap() {
    if (this.config?.tap_action) {
      this._dispatchAction('tap')
      return
    }

    this.openEntityPopover(this.config.entity)
  }

  _dispatchAction(kind: 'tap' | 'hold' | 'double_tap') {
    const key =
      kind === 'tap'
        ? 'tap_action'
        : kind === 'hold'
          ? 'hold_action'
          : 'double_tap_action'
    const action =
      this.config?.[key] ??
      (kind === 'tap' ? { action: 'more-info' } : { action: 'none' })
    fireEvent(this, 'hass-action', {
      config: this.config,
      action,
    })
  }

  getCardSize() {
    if (!this.config) return 1

    const headerRows = this.config.embedded === true || this.header ? 1 : 0
    const entityRows =
      this.showEntities && this.entities?.length
        ? Math.max(1, Math.ceil(this.entities.length / 2))
        : 0
    const setpointRows =
      this.config.hide_setpoint === true ||
      (this.config.hide_setpoint_when_off === true &&
        this.entity?.state === HVAC_MODES.OFF) ||
      (this.config.hide?.setpoint_when_off === true &&
        this.entity?.state === HVAC_MODES.OFF)
        ? 0
        : 1
    const modeRows =
      this.modes?.filter((mode) => {
        if (
          mode.hide_when_off === true &&
          this.entity?.state === HVAC_MODES.OFF
        ) {
          return false
        }
        return (mode.list ?? []).some(
          ({ hide_when_off }) =>
            !(hide_when_off === true && this.entity?.state === HVAC_MODES.OFF)
        )
      }).length ?? 0
    const footerRows = this.footer?.some(
      ({ hide_when_off }) =>
        !(hide_when_off === true && this.entity?.state === HVAC_MODES.OFF)
    )
      ? 1
      : 0
    return Math.max(
      1,
      headerRows + entityRows + setpointRows + modeRows + footerRows
    )
  }

  getUnit(): string | boolean {
    if (['boolean', 'string'].includes(typeof this.config.unit)) {
      return this.config?.unit
    }

    const entityDomain = this.config.entity.split('.')[0]
    if (entityDomain === 'fan' || entityDomain === 'humidifier') {
      return '%'
    }

    return this._hass.config?.unit_system?.temperature ?? false
  }
}
