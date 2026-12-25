#include "scanner.hpp"
#include <opencv2/imgcodecs.hpp>
#include <iostream>
int main(int n,char** args) {
    if(n<2) return 1;
    if(std::string(args[1])=="--scanned") {
        if(n<6) return 1;
        std::vector<double> starts;
        for(int i=6;i<n;++i) starts.push_back(std::stod(args[i]));
        const std::vector<std::string> other{args[4]};
        std::cout<<exam::processScanned(args[2],args[3],args[5],starts,other).json()<<"\n";
        return 0;
    }
    if(std::string(args[1])=="--track") {
        exam::PageTracker tracker;
        double timestamp;
        std::string path;
        while(std::cin>>timestamp && std::getline(std::cin>>std::ws,path)) {
            auto frame=cv::imread(path,cv::IMREAD_GRAYSCALE);
            if(frame.empty()) return 2;
            std::cout<<tracker.update(frame,timestamp,n>2?args[2]:"").json()<<"\n";
        }
        return 0;
    }
    auto gray=cv::imread(args[1],cv::IMREAD_GRAYSCALE);
    if(gray.empty()) return 2;
    std::cout<<exam::preview(gray).json()<<"\n";
    std::vector<double> starts;
    for(int i=4;i<n;++i) starts.push_back(std::stod(args[i]));
    std::cout<<exam::process(args[1],n>2 && std::string(args[2])!="-"?args[2]:"",
                             n>3?args[3]:"",starts).json()<<"\n";
}
