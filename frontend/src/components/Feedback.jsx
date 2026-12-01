export function Feedback({text,onDismiss}) {
 return <div className="transfer-message feedback" role="status"><span>{text}</span><button className="text-button" type="button" onClick={onDismiss} aria-label="Đóng thông báo">×</button></div>;
}
