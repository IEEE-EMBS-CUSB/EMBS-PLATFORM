import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        disallow: [
          "/hr",
          "/member",
          "/attendee",
          "/events-admin",
          "/login",
          "/checkin",
          "/api",
        ],
      },
    ],
  };
}
