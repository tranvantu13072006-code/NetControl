import { useState } from 'react';

const whole = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const number = value => whole.format(value);
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });
function DataTable({rows,series,unit}) {
  return <details className="chart-data"><summary>Xem bảng số liệu ({unit})</summary><div className="history-scroll"><table className="history-table"><thead><tr><th scope="col">Ngày / nhóm</th>{series.map(s=><th scope="col" key={s.key}>{s.label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.label}><th scope="row">{row.label}</th>{series.map(s=><td key={s.key}>{row[s.key]===null?'Chưa hỗ trợ':number(row[s.key])}</td>)}</tr>)}</tbody></table></div></details>;
}
export function BarChart({title,description,rows,series,unit='VND'}) {
  const [tip,setTip]=useState('');
  const max = Math.max(0, ...rows.flatMap(row => series.map(s => row[s.key] ?? 0)));
  const width = Math.max(560, rows.length * 32 + 80);
  const height = 230, left = 58, bottom = 32, top = 18, plotHeight = height - bottom - top;
  const group = (width - left - 16) / Math.max(rows.length, 1);
  const bar = Math.min(36, group / (series.length + 1));
  const ticks = [...new Set([0, Math.ceil(max / 2), max])];
  return <section className="chart-panel surface"><div className="section-heading"><div><h3>{title}</h3><p className="history-note">{description}</p></div><span className="chart-unit">{unit}</span></div>
    <ul className="chart-legend">{series.map(s=><li key={s.key}><span style={{background:s.color}}/>{s.label}</li>)}</ul>
    {max === 0 ? <p className="chart-empty">Chưa có giá trị trong kỳ đã chọn. Bạn có thể đổi ngày hoặc chọn kỳ 30 ngày.</p> :
      <div className="chart-plot"><svg className="bar-chart" style={{ '--plot-width': `${width}px` }} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${title}. Đơn vị ${unit}. Bảng số liệu ở bên dưới.`}>
        {ticks.map(value => {
          const y = height - bottom - value / max * plotHeight;
          return <g key={value}><line x1={left} x2={width - 16} y1={y} y2={y} className="chart-gridline" /><text x={left - 8} y={y + 4} textAnchor="end">{compact.format(value)}</text></g>;
        })}
        {rows.map((row, index) => {
          const center = left + (index + 0.5) * group;
          return <g key={row.label}>
            {series.map((item, seriesIndex) => {
              const value = row[item.key] ?? 0;
              if (value === 0) return null;
              const barHeight = value / max * plotHeight;
              const label = `${row.label} · ${item.label} · ${number(value)} ${unit}`;
              return <rect key={item.key} x={center + (seriesIndex - series.length / 2 + 0.1) * bar} y={height - bottom - barHeight}
                width={bar * 0.8} height={barHeight} rx="2" fill={item.color} tabIndex={0} aria-label={label}
                onFocus={() => setTip(label)} onBlur={() => setTip('')} onMouseEnter={() => setTip(label)} onMouseLeave={() => setTip('')} onPointerDown={() => setTip(label)}><title>{label}</title></rect>;
            })}
            {(rows.length <= 10 || index % 5 === 0 || index === rows.length - 1) && <text x={center} y={height - 12} textAnchor="middle">{row.label.slice(5).split('-').reverse().join('/')}</text>}
          </g>;
        })}
      </svg></div>}
    {max > 0 && <div className="chart-tooltip" role="tooltip" data-value={Boolean(tip)}>{tip || 'Chọn một cột để xem giá trị. Bảng bên dưới có đủ các ngày.'}</div>}
    <DataTable rows={rows} series={series} unit={unit}/>
  </section>;
}
export function DonutChart({title,description,items,unit='máy logic'}) {
  const total=items.reduce((sum,item)=>sum+item.value,0), radius=42,circumference=2*Math.PI*radius;
  let offset=0;
  return <section className="chart-panel surface"><div className="section-heading"><div><h3>{title}</h3><p className="history-note">{description}</p></div></div>
    {total===0?<p className="chart-empty">Chưa có dữ liệu trong phạm vi này.</p>:<div className="donut-layout"><svg className="donut-chart" viewBox="0 0 120 120" role="img" aria-label={`${title}: ${number(total)} ${unit}. ${items.map(item=>`${item.label}: ${number(item.value)}`).join('; ')}`}><circle cx="60" cy="60" r={radius} fill="none" stroke="var(--border)" strokeWidth="16"/>{items.filter(item=>item.value>0).map(item=>{const length=item.value/total*circumference,start=offset;offset+=length;return <circle key={item.key} cx="60" cy="60" r={radius} fill="none" stroke={item.color} strokeWidth="16" strokeDasharray={`${length} ${circumference-length}`} strokeDashoffset={-start} transform="rotate(-90 60 60)"><title>{`${item.label}: ${number(item.value)} ${unit}`}</title></circle>;})}<text x="60" y="58" textAnchor="middle" className="donut-total">{compact.format(total)}</text><text x="60" y="74" textAnchor="middle">{unit}</text></svg><ul className="donut-legend">{items.map(item=><li key={item.key}><span className="legend-dot" style={{background:item.color}}/><span>{item.label}</span><strong>{number(item.value)}{unit==='VND'?' ₫':''}</strong></li>)}</ul></div>}
    <DataTable rows={items.map(item=>({label:item.label,value:item.value}))} series={[{key:'value',label:unit}]} unit={unit}/>
  </section>;
}
