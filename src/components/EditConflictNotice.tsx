"use client";

export function EditConflictNotice({ message, href }: { message: string; href: string }) {
  return (
    <div className="warn space-y-2" data-testid="edit-conflict">
      <p role="alert">{message}</p>
      <div className="flex flex-wrap gap-2">
        <a href={href} target="_blank" rel="noopener" className="btn">
          최신 내용을 새 탭에서 보기
        </a>
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (window.confirm("이 화면에 적어 둔 내용을 지우고 최신 내용을 불러올까요?")) window.location.reload();
          }}
        >
          이 화면에 최신 내용 불러오기
        </button>
      </div>
    </div>
  );
}
