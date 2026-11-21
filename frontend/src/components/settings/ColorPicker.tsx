import { cls } from '../../lib/cls'
import { PALETTE } from '../../lib/colors'
import { Icon } from '../Icon'

export function ColorPicker({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return (
    <div className="palette">
      {PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          className={cls('palette__swatch', c === value.toLowerCase() && 'palette__swatch--on')}
          style={{ background: c }}
          onClick={() => onPick(c)}
          aria-label={`Use colour ${c}`}
          aria-pressed={c === value.toLowerCase()}
        />
      ))}
      <label className="palette__custom" title="Pick any colour">
        <input type="color" value={value} onChange={(e) => onPick(e.target.value)} />
        <Icon name="palette" size={16} />
      </label>
    </div>
  )
}
