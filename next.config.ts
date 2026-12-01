import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // 물건 사진은 화면에서 한 장씩(20MB까지) 보낸다. multipart 머리말이 붙으므로 여유를 둔다.
      // CSV 가져오기는 각 액션이 파일 크기(1MB)를 따로 확인한다.
      bodySizeLimit: "21mb",
    },
    // 프록시(src/proxy.ts)가 있으면 Next.js가 모든 요청 본문을 이 크기까지만 담아 둔다. 넘는 부분은 오류 없이 잘려
    // 사진이 깨진 채 도착하므로, 서버 액션 한도와 같게 둔다.
    proxyClientMaxBodySize: "21mb",
  },
};

export default nextConfig;
