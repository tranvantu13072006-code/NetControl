import { MissionIcon } from './MissionIcon.jsx';
import { incidentGuide } from './incidentGuide.js';

const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium' });
const labels = { critical: 'Ưu tiên cao', warning: 'Cảnh báo', info: 'Theo dõi' };

function Observation({ label, value, at }) {
  return <div><dt>{label}</dt><dd>{value}{Number.isFinite(at) &&
    <small><time dateTime={new Date(at).toISOString()}>{date.format(at)}</time></small>}</dd></div>;
}

function Steps({ guide }) {
  return <>
    <p>{guide.cause}</p>
    <ol>{guide.checks.map(step => <li key={step}>{step}</li>)}</ol>
    <p>{guide.next}</p>
  </>;
}

export function IncidentGuide({ row, model, monitoring, onOpenMachine, onSync }) {
  const guide = incidentGuide(row, model, monitoring);
  if (!guide) return null;
  const [primary, ...others] = guide.cases;
  return <section className="mc-guide" aria-label={'Hướng dẫn xử lý ' + row.machineId}>
    <h4><MissionIcon name="alert" size={16} /> Hướng dẫn xử lý</h4>
    <span className="mc-guide-severity" data-severity={primary.severity}>{labels[primary.severity]}</span>
    <strong>{primary.title}</strong>
    <dl className="mc-facts">
      <Observation label="Client" value={guide.client} at={guide.clientAt} />
      <Observation label="Agent" value={guide.agent} at={guide.agentAt} />
      <Observation label="Phiên Server" value={guide.session} at={guide.sessionAt} />
    </dl>
    <details className="mc-provenance">
      <summary>Checklist kiểm tra <MissionIcon name="caret" size={14} /></summary>
      <Steps guide={primary} />
      {others.length > 0 && <ul className="mc-guide-context">
        {others.map(item => <li key={item.id}><details className="mc-provenance">
          <summary>{item.title}</summary><Steps guide={item} />
        </details></li>)}
      </ul>}
      <div className="mc-inspector-actions">
        {onSync && <button type="button" onClick={onSync}>Đồng bộ lại</button>}
        {row.registered && <button type="button" onClick={() => onOpenMachine(row.machineId)}>Quản lý máy</button>}
      </div>
    </details>
  </section>;
}
