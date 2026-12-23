// Dimillian 3D Studio — C++17 多线程 CPU Path Tracer 光照烘焙器模板（含 3D Light Probe Grid）
//
// 参考 Afterlight 混合光照引擎的离线烘焙管线：
// 1. 零第三方库依赖，本机 `clang++ -O3 -std=c++17 -pthread` 秒编即跑；
// 2. 双通道分离 Lightmap 输出：直射天光/太阳光 (`direct.ppm`) 与室内多反弹间接光 (`bounce.ppm`)
//    分开存储并合成 (`combined.ppm`)，支撑浏览器 `G` 键实时开关反弹光对比；
// 3. 3D Light Probe Grid (`light_probes.json`)：在房间空间布置三维 6 向光照探针网格
//    （+X/-X/+Y/-Y/+Z/-Z 各分 direct/bounce），供无独立 Lightmap 的百万微碎屑、漂浮道具与动态物体采样。
//
// 接入具体项目时，由实现者（或编码代理）替换 `Scene` 几何加载与 UV Lightmap 展开逻辑即可。

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <string>
#include <thread>
#include <vector>

namespace fs = std::filesystem;

struct Vec3 {
    double x = 0.0, y = 0.0, z = 0.0;
    Vec3() = default;
    Vec3(double x_, double y_, double z_) : x(x_), y(y_), z(z_) {}
    Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
    Vec3 operator*(double s) const { return {x * s, y * s, z * s}; }
    Vec3 operator*(const Vec3& o) const { return {x * o.x, y * o.y, z * o.z}; }
    Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
};

inline double dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline double length(const Vec3& v) { return std::sqrt(dot(v, v)); }
inline Vec3 normalize(const Vec3& v) {
    double l = length(v);
    return l > 1e-12 ? v * (1.0 / l) : Vec3(0, 1, 0);
}

struct Rng {
    uint64_t state;
    explicit Rng(uint64_t seed) : state(seed ? seed : 0x9e3779b97f4a7c15ULL) {}
    uint32_t next_u32() {
        uint64_t x = state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        state = x;
        return static_cast<uint32_t>((x * 0x2545F4914F6CDD1DULL) >> 32);
    }
    double uniform() { return (next_u32() + 0.5) / 4294967296.0; }
};

struct Ray {
    Vec3 o, d;
};

struct Quad {
    Vec3 p0, u, v;
    Vec3 normal;
    Vec3 albedo;
    Vec3 emission;
    bool two_sided = true;

    Quad(Vec3 p0_, Vec3 u_, Vec3 v_, Vec3 albedo_, Vec3 emission_ = {0, 0, 0})
        : p0(p0_), u(u_), v(v_), normal(normalize(cross(u_, v_))), albedo(albedo_), emission(emission_) {}
};

struct Hit {
    double t = std::numeric_limits<double>::infinity();
    Vec3 pos;
    Vec3 normal;
    Vec3 albedo;
    Vec3 emission;
    bool valid = false;
};

static bool intersect_quad(const Ray& r, const Quad& q, double tmin, double tmax, Hit& hit) {
    double denom = dot(r.d, q.normal);
    if (std::fabs(denom) < 1e-9) return false;
    double t = dot(q.p0 - r.o, q.normal) / denom;
    if (t < tmin || t >= tmax) return false;
    Vec3 p = r.o + r.d * t;
    Vec3 rel = p - q.p0;
    double uu = dot(q.u, q.u);
    double vv = dot(q.v, q.v);
    double uv = dot(q.u, q.v);
    double ru = dot(rel, q.u);
    double rv = dot(rel, q.v);
    double det = uu * vv - uv * uv;
    if (std::fabs(det) < 1e-12) return false;
    double s = (ru * vv - rv * uv) / det;
    double w = (uu * rv - uv * ru) / det;
    if (s < 0.0 || s > 1.0 || w < 0.0 || w > 1.0) return false;

    hit.t = t;
    hit.pos = p;
    hit.normal = denom < 0.0 ? q.normal : (q.two_sided ? q.normal * -1.0 : q.normal);
    hit.albedo = q.albedo;
    hit.emission = q.emission;
    hit.valid = true;
    return true;
}

struct Scene {
    std::vector<Quad> quads;
    Vec3 sun_dir = normalize(Vec3(0.45, 0.72, -0.52));
    Vec3 sun_radiance = Vec3(7.5, 5.6, 3.6);
    Vec3 sky_radiance = Vec3(0.18, 0.24, 0.34);

    bool trace(const Ray& r, Hit& best, double tmax = 1e9) const {
        bool any = false;
        best.t = tmax;
        best.valid = false;
        for (const auto& q : quads) {
            Hit h;
            if (intersect_quad(r, q, 1e-4, best.t, h)) {
                best = h;
                any = true;
            }
        }
        return any;
    }

    bool visible_to_sun(const Vec3& p, const Vec3& n) const {
        Hit h;
        Ray shadow_ray{p + n * 1e-3, sun_dir};
        return !trace(shadow_ray, h, 1e6);
    }
};

static Vec3 sample_cosine_hemisphere(const Vec3& n, Rng& rng) {
    double r1 = rng.uniform();
    double r2 = rng.uniform();
    double phi = 2.0 * M_PI * r1;
    double r = std::sqrt(r2);
    double x = r * std::cos(phi);
    double y = r * std::sin(phi);
    double z = std::sqrt(std::max(0.0, 1.0 - r2));

    Vec3 up = std::fabs(n.y) < 0.999 ? Vec3(0, 1, 0) : Vec3(1, 0, 0);
    Vec3 tangent = normalize(cross(up, n));
    Vec3 bitangent = cross(n, tangent);
    return normalize(tangent * x + bitangent * y + n * z);
}

static void trace_hemisphere_point(
    const Scene& scene,
    const Vec3& p,
    const Vec3& n,
    int spp,
    int max_bounces,
    Rng& rng,
    Vec3& out_direct,
    Vec3& out_bounce
) {
    Vec3 acc_direct{0, 0, 0};
    Vec3 acc_bounce{0, 0, 0};

    for (int s = 0; s < spp; ++s) {
        double sun_ndotl = std::max(0.0, dot(n, scene.sun_dir));
        if (sun_ndotl > 0.0 && scene.visible_to_sun(p, n)) {
            acc_direct += scene.sun_radiance * sun_ndotl;
        }

        Vec3 dir = sample_cosine_hemisphere(n, rng);
        Ray ray{p + n * 1e-3, dir};
        Vec3 throughput(1.0, 1.0, 1.0);

        for (int b = 1; b <= max_bounces; ++b) {
            Hit hit;
            if (!scene.trace(ray, hit)) {
                if (b == 1) acc_direct += scene.sky_radiance;
                else acc_bounce += throughput * scene.sky_radiance;
                break;
            }
            if (length(hit.emission) > 0.0) {
                acc_bounce += throughput * hit.emission;
            }
            double hit_sun = std::max(0.0, dot(hit.normal, scene.sun_dir));
            if (hit_sun > 0.0 && scene.visible_to_sun(hit.pos, hit.normal)) {
                acc_bounce += throughput * hit.albedo * scene.sun_radiance * (hit_sun / M_PI);
            }
            throughput = throughput * hit.albedo;
            double p_survive = std::clamp(std::max({throughput.x, throughput.y, throughput.z}), 0.05, 0.95);
            if (b >= 2 && rng.uniform() > p_survive) break;
            if (b >= 2) throughput = throughput * (1.0 / p_survive);

            ray = Ray{hit.pos + hit.normal * 1e-3, sample_cosine_hemisphere(hit.normal, rng)};
        }
    }

    double inv_spp = 1.0 / std::max(1, spp);
    out_direct = acc_direct * inv_spp;
    out_bounce = acc_bounce * inv_spp;
}

static Scene build_afterlight_demo_scene() {
    Scene s;
    // 1. 绿色釉面泳池底板 (y = 0) — 夕阳直晒区
    s.quads.emplace_back(Vec3(0, 0, 0), Vec3(6, 0, 0), Vec3(0, 0, 6), Vec3(0.22, 0.72, 0.52));
    // 2. 屋顶遮阳挑檐（挡住 z=0 墙面直射阳光）
    s.quads.emplace_back(Vec3(0, 3.6, 0), Vec3(6, 0, 0), Vec3(0, 0, 2.2), Vec3(0.45, 0.43, 0.40));
    // 3. 左侧暖棕砖墙 (x = 0)
    s.quads.emplace_back(Vec3(0, 0, 0), Vec3(0, 0, 6), Vec3(0, 3.6, 0), Vec3(0.76, 0.42, 0.28));
    // 4. 背光涂鸦墙 (z = 0)
    s.quads.emplace_back(Vec3(0, 0, 0), Vec3(6, 0, 0), Vec3(0, 3.6, 0), Vec3(0.78, 0.78, 0.76));
    return s;
}

static uint8_t to_srgb_u8(double linear) {
    double mapped = linear / (1.0 + std::max(0.0, linear));
    double gamma = std::pow(std::clamp(mapped, 0.0, 1.0), 1.0 / 2.2);
    return static_cast<uint8_t>(std::clamp(std::lround(gamma * 255.0), 0L, 255L));
}

static void write_ppm(const fs::path& path, int w, int h, const std::vector<Vec3>& buf) {
    std::ofstream out(path, std::ios::binary);
    out << "P6\n" << w << " " << h << "\n255\n";
    for (int y = h - 1; y >= 0; --y) {
        for (int x = 0; x < w; ++x) {
            const Vec3& c = buf[static_cast<size_t>(y) * w + x];
            uint8_t rgb[3] = {to_srgb_u8(c.x), to_srgb_u8(c.y), to_srgb_u8(c.z)};
            out.write(reinterpret_cast<const char*>(rgb), 3);
        }
    }
}

struct LightProbe {
    Vec3 pos;
    Vec3 direct[6];
    Vec3 bounce[6];
};

static void write_probes_json(
    const fs::path& path,
    int nx, int ny, int nz,
    const Vec3& bmin,
    const Vec3& bmax,
    const std::vector<LightProbe>& probes
) {
    static const char* DIRS[6] = {"+x", "-x", "+y", "-y", "+z", "-z"};
    std::ofstream out(path);
    out << std::fixed << std::setprecision(5);
    out << "{\n"
        << "  \"format\": \"dimillian-light-probes-v1\",\n"
        << "  \"grid\": [" << nx << ", " << ny << ", " << nz << "],\n"
        << "  \"bounds_min\": [" << bmin.x << ", " << bmin.y << ", " << bmin.z << "],\n"
        << "  \"bounds_max\": [" << bmax.x << ", " << bmax.y << ", " << bmax.z << "],\n"
        << "  \"probes\": [\n";
    for (size_t i = 0; i < probes.size(); ++i) {
        const auto& pr = probes[i];
        out << "    {\"pos\": [" << pr.pos.x << ", " << pr.pos.y << ", " << pr.pos.z << "], \"direct\": {";
        for (int d = 0; d < 6; ++d) {
            out << "\"" << DIRS[d] << "\": [" << pr.direct[d].x << ", " << pr.direct[d].y << ", " << pr.direct[d].z << "]";
            if (d < 5) out << ", ";
        }
        out << "}, \"bounce\": {";
        for (int d = 0; d < 6; ++d) {
            out << "\"" << DIRS[d] << "\": [" << pr.bounce[d].x << ", " << pr.bounce[d].y << ", " << pr.bounce[d].z << "]";
            if (d < 5) out << ", ";
        }
        out << "}}" << (i + 1 < probes.size() ? "," : "") << "\n";
    }
    out << "  ]\n}\n";
}

int main(int argc, char** argv) {
    int width = 128;
    int height = 96;
    int spp = 128;
    int max_bounces = 4;
    int probe_nx = 4, probe_ny = 3, probe_nz = 4;
    int probe_spp = 64;
    fs::path out_dir = "./baked_out";

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--width" && i + 1 < argc) width = std::atoi(argv[++i]);
        else if (arg == "--height" && i + 1 < argc) height = std::atoi(argv[++i]);
        else if (arg == "--spp" && i + 1 < argc) spp = std::atoi(argv[++i]);
        else if (arg == "--bounces" && i + 1 < argc) max_bounces = std::atoi(argv[++i]);
        else if (arg == "--probe-spp" && i + 1 < argc) probe_spp = std::atoi(argv[++i]);
        else if (arg == "--probe-grid" && i + 1 < argc) {
            std::sscanf(argv[++i], "%dx%dx%d", &probe_nx, &probe_ny, &probe_nz);
        }
        else if (arg == "--out-dir" && i + 1 < argc) out_dir = argv[++i];
    }

    fs::create_directories(out_dir);
    const Scene scene = build_afterlight_demo_scene();
    const Vec3 wall_normal(0, 0, 1);

    std::vector<Vec3> direct_buf(static_cast<size_t>(width) * height);
    std::vector<Vec3> bounce_buf(static_cast<size_t>(width) * height);
    std::vector<Vec3> combined_buf(static_cast<size_t>(width) * height);

    auto t0 = std::chrono::steady_clock::now();
    unsigned int num_threads = std::max(1u, std::thread::hardware_concurrency());
    std::atomic<int> next_row{0};

    // 1. 烘焙 2D 表面 Lightmap（分通道：direct + bounce）
    auto lm_worker = [&]() {
        while (true) {
            int y = next_row.fetch_add(1);
            if (y >= height) break;
            for (int x = 0; x < width; ++x) {
                Rng rng(static_cast<uint64_t>(y * width + x + 1) * 0x9e3779b97f4a7c15ULL);
                double u = (x + 0.5) / width;
                double v = (y + 0.5) / height;
                Vec3 p(u * 6.0, v * 3.6, 0.002);
                Vec3 d_avg, b_avg;
                trace_hemisphere_point(scene, p, wall_normal, spp, max_bounces, rng, d_avg, b_avg);
                size_t idx = static_cast<size_t>(y) * width + x;
                direct_buf[idx] = d_avg;
                bounce_buf[idx] = b_avg;
                combined_buf[idx] = d_avg + b_avg;
            }
        }
    };

    std::vector<std::thread> pool;
    pool.reserve(num_threads);
    for (unsigned int t = 0; t < num_threads; ++t) pool.emplace_back(lm_worker);
    for (auto& th : pool) th.join();

    // 2. 烘焙 3D Light Probe 网格（6 方向环境光，供动态物件与百万碎屑采样）
    const Vec3 bmin(0.4, 0.3, 0.4);
    const Vec3 bmax(5.6, 3.2, 5.6);
    const Vec3 axis_dirs[6] = {
        {1, 0, 0}, {-1, 0, 0},
        {0, 1, 0}, {0, -1, 0},
        {0, 0, 1}, {0, 0, -1},
    };
    const int total_probes = std::max(0, probe_nx * probe_ny * probe_nz);
    std::vector<LightProbe> probes(static_cast<size_t>(total_probes));
    std::atomic<int> next_probe{0};

    auto probe_worker = [&]() {
        while (true) {
            int idx = next_probe.fetch_add(1);
            if (idx >= total_probes) break;
            int iz = idx / (probe_nx * probe_ny);
            int rem = idx % (probe_nx * probe_ny);
            int iy = rem / probe_nx;
            int ix = rem % probe_nx;
            double fx = probe_nx > 1 ? static_cast<double>(ix) / (probe_nx - 1) : 0.5;
            double fy = probe_ny > 1 ? static_cast<double>(iy) / (probe_ny - 1) : 0.5;
            double fz = probe_nz > 1 ? static_cast<double>(iz) / (probe_nz - 1) : 0.5;
            Vec3 pos(
                bmin.x + fx * (bmax.x - bmin.x),
                bmin.y + fy * (bmax.y - bmin.y),
                bmin.z + fz * (bmax.z - bmin.z)
            );
            probes[static_cast<size_t>(idx)].pos = pos;
            Rng rng(static_cast<uint64_t>(idx + 99991) * 0xbf58476d1ce4e5b9ULL);
            for (int d = 0; d < 6; ++d) {
                trace_hemisphere_point(
                    scene, pos, axis_dirs[d], probe_spp, max_bounces, rng,
                    probes[static_cast<size_t>(idx)].direct[d],
                    probes[static_cast<size_t>(idx)].bounce[d]
                );
            }
        }
    };

    pool.clear();
    for (unsigned int t = 0; t < num_threads; ++t) pool.emplace_back(probe_worker);
    for (auto& th : pool) th.join();

    auto t1 = std::chrono::steady_clock::now();
    double elapsed_sec = std::chrono::duration<double>(t1 - t0).count();

    write_ppm(out_dir / "direct.ppm", width, height, direct_buf);
    write_ppm(out_dir / "bounce.ppm", width, height, bounce_buf);
    write_ppm(out_dir / "combined.ppm", width, height, combined_buf);
    write_probes_json(out_dir / "light_probes.json", probe_nx, probe_ny, probe_nz, bmin, bmax, probes);

    Vec3 sum_direct{0, 0, 0}, sum_bounce{0, 0, 0};
    for (size_t i = 0; i < direct_buf.size(); ++i) {
        sum_direct += direct_buf[i];
        sum_bounce += bounce_buf[i];
    }
    double inv_n = 1.0 / static_cast<double>(direct_buf.size());
    Vec3 mean_d = sum_direct * inv_n;
    Vec3 mean_b = sum_bounce * inv_n;

    std::ofstream stats(out_dir / "bake_stats.json");
    stats << "{\n"
          << "  \"width\": " << width << ",\n"
          << "  \"height\": " << height << ",\n"
          << "  \"spp\": " << spp << ",\n"
          << "  \"max_bounces\": " << max_bounces << ",\n"
          << "  \"probe_count\": " << probes.size() << ",\n"
          << "  \"probe_grid\": [" << probe_nx << ", " << probe_ny << ", " << probe_nz << "],\n"
          << "  \"threads\": " << num_threads << ",\n"
          << "  \"elapsed_sec\": " << elapsed_sec << ",\n"
          << "  \"mean_direct_rgb\": [" << mean_d.x << ", " << mean_d.y << ", " << mean_d.z << "],\n"
          << "  \"mean_bounce_rgb\": [" << mean_b.x << ", " << mean_b.y << ", " << mean_b.z << "]\n"
          << "}\n";

    std::cout << "[dimillian-baker] Done " << width << "x" << height
              << " @ " << spp << " spp + " << probes.size() << " 3D probes in "
              << elapsed_sec << "s on " << num_threads << " threads.\n"
              << "[dimillian-baker] mean_bounce_rgb=(" << mean_b.x << ", "
              << mean_b.y << ", " << mean_b.z << ") -> " << out_dir.string() << "\n";
    return 0;
}
