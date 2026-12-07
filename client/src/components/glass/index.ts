/**
 * The application-facing Liquid Glass adapter surface.
 *
 * Application code imports glass primitives from this module only so upgrades
 * to the vendored registry under `components/liquid-glass/` touch one adapter.
 */
export {
  GlassActionButton,
  GlassBadge,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassCard,
  GlassLens,
  GlassPopupAnchor,
  GlassPopupSurface,
  GlassPopupText,
  GlassSlideToConfirm,
  GlassTabs,
  useGlassPopup,
  type GlassActionButtonProps,
  type GlassBadgeProps,
  type GlassButtonGroupItemProps,
  type GlassButtonGroupProps,
  type GlassButtonProps,
  type GlassButtonSize,
  type GlassCardProps,
  type GlassLensProps,
  type GlassPopup,
  type GlassPopupFrom,
  type GlassPopupOpening,
  type GlassSlideState,
  type GlassSlideToConfirmProps,
  type GlassTabOption,
  type GlassTabsProps,
} from '@/components/liquid-glass'

export {
  GlassMenu,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuTrigger,
  type GlassMenuContentProps,
  type GlassMenuItemProps,
  type GlassMenuProps,
  type GlassMenuTriggerProps,
} from '@/components/liquid-glass/glass-menu'

export {
  GlassSelect,
  type GlassSelectOption,
  type GlassSelectProps,
} from '@/components/liquid-glass/glass-select'

export {
  Checkbox as GlassCheckbox,
  type CheckboxProps as GlassCheckboxProps,
} from '@/components/liquid-glass/controls/Checkbox'

export {
  Switch as GlassSwitch,
  type SwitchProps as GlassSwitchProps,
} from '@/components/liquid-glass/controls/Switch'

export {
  GlassSegmented,
  type GlassSegmentedOption,
  type GlassSegmentedProps,
} from './GlassSegmented'

export {
  GlassSearch,
  type GlassSearchItem,
  type GlassSearchLayer,
  type GlassSearchProps,
} from '@/components/liquid-glass/glass-search'

export {
  GlassInput,
  GlassInputError,
  INPUT_ERROR,
  INPUT_SHAKE,
  type GlassInputErrorProps,
  type GlassInputProps,
  type GlassInputSize,
} from '@/components/liquid-glass/glass-input'

export {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogIcon,
  GlassDialogTitle,
  GlassDialogTrigger,
  createDialogController,
  type GlassDialogContentProps,
  type GlassDialogProps,
  type GlassDialogCloseProps,
} from '@/components/liquid-glass/glass-dialog'

export {
  sweepThemeChange,
  type ResolvedTheme,
  type SweepThemeChangeOptions,
} from './themeSweep'
