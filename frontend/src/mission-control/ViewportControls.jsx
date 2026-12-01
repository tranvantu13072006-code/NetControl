import { MissionIcon } from './MissionIcon.jsx';

function Control({ name, label, onClick, disabled }) {
  return <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled}>
    <MissionIcon name={name} size={17} />
  </button>;
}

export function ViewportControls({ zoomIn, zoomOut, fit, fitLabel, locate, canLocate, rotate }) {
  return <div className="mc-viewport-controls" role="group" aria-label="Điều khiển góc nhìn">
    {rotate && <><Control name="rotateLeft" label="Xoay trái" onClick={() => rotate(-1)} />
      <Control name="rotateRight" label="Xoay phải" onClick={() => rotate(1)} /></>}
    <Control name="plus" label="Phóng to" onClick={zoomIn} />
    <Control name="minus" label="Thu nhỏ" onClick={zoomOut} />
    <Control name="fit" label={fitLabel} onClick={fit} />
    <Control name="target" label="Định vị lựa chọn" onClick={locate} disabled={!canLocate} />
  </div>;
}
