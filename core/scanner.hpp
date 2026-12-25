#pragma once
#include <opencv2/core.hpp>
#include <string>
#include <vector>

namespace exam {
struct Result {
    std::string status = "corners";
    std::string reason;
    std::vector<cv::Point2f> corners;
    double sharpness = 0, contrast = 0, coverage = 0, overlap = 0;
    int matches = 0, inliers = 0;
    cv::Mat matrix, pageMatrix;
    double angle = 0, error90 = 0, displacement = 0;
    std::vector<cv::Rect> regions;
    cv::Size imageSize;
    std::string json() const;
};
Result preview(const cv::Mat& gray);
class PageTracker {
public:
    static constexpr int holdMs=380, fullScanMs=950, maxGapMs=450;
    Result update(const cv::Mat& gray, double timestampMs, const std::string& flatReference = {});
private:
    bool printFits(const cv::Mat& gray, const std::vector<cv::Point2f>& page);
    cv::Size frameSize;
    std::vector<cv::Point2f> corners, velocity, ambiguousBoundary;
    std::string referencePath;
    cv::Mat referenceDescriptors;
    std::vector<cv::KeyPoint> referencePoints;
    double measuredAt=-1, checkedAt=-1;
};
Result process(const std::string& path, const std::string& blank, const std::string& output,
               const std::vector<double>& starts = {});
Result processScanned(const std::string& path, const std::string& blank, const std::string& output,
                      const std::vector<double>& starts, const std::vector<std::string>& otherBlanks);
}
